package nativeapi

import (
	"context"
	"encoding/json"
	"errors"
	"maps"
	"net/http"
	"slices"
	"strings"
	"time"
	"unicode"

	. "github.com/Masterminds/squirrel"
	"github.com/deluan/sanitize"
	"github.com/go-chi/chi/v5"
	"github.com/navidrome/navidrome/log"
	"github.com/navidrome/navidrome/model"
	"github.com/navidrome/navidrome/utils/req"
	"github.com/navidrome/navidrome/utils/slice"
	"golang.org/x/sync/errgroup"
)

const (
	searchDefaultCount = 6
	searchMaxCount     = 100
)

type searchResponse struct {
	Artists   model.Artists    `json:"artists"`
	Albums    model.Albums     `json:"albums"`
	Songs     model.MediaFiles `json:"songs"`
	Playlists model.Playlists  `json:"playlists"`
}

// searchScopes are the request flags that narrow a search to a subset of the library, the way the
// list views do (favourites, top rated, played). Each is a filter on the user's annotations.
var searchScopes = map[string]Sqlizer{
	"starred":         Eq{"starred": true},
	"has_rating":      Gt{"rating": 0},
	"recently_played": Gt{"play_count": 0},
}

func (api *Router) addSearchRoute(r chi.Router) {
	r.Get("/search", search(api.ds))
}

// searchPage reads the count/offset pair of one result type. A count of 0 skips that type, which
// lets the UI page a single section without paying for the other two.
func searchPage(p *req.Values, kind string, filters Sqlizer) model.QueryOptions {
	return model.QueryOptions{
		Max:     min(max(p.IntOr(kind+"Count", searchDefaultCount), 0), searchMaxCount),
		Offset:  max(p.IntOr(kind+"Offset", 0), 0),
		Filters: filters,
	}
}

// searchFilters builds the filter shared by artists, albums and songs: the requested libraries and
// any of the searchScopes.
func searchFilters(p *req.Values) Sqlizer {
	var filters And
	if libraryIDs, _ := p.Ints("library_id"); len(libraryIDs) > 0 {
		filters = append(filters, Eq{"library_id": libraryIDs})
	}
	for _, flag := range slices.Sorted(maps.Keys(searchScopes)) {
		if p.BoolOr(flag, false) {
			filters = append(filters, searchScopes[flag])
		}
	}
	switch len(filters) {
	case 0:
		return nil
	case 1:
		return filters[0]
	}
	return filters
}

// search backs the UI's search-as-you-type: artists, albums, songs and playlists matching q in one
// round trip. The first three are ranked by the same engine as Subsonic's search3 (see
// persistence/sql_search.go); playlists, which have no search index, match on their name.
func search(ds model.DataStore) http.HandlerFunc {
	return func(w http.ResponseWriter, r *http.Request) {
		ctx := r.Context()
		p := req.Params(r)
		res := searchResponse{
			Artists: model.Artists{}, Albums: model.Albums{}, Songs: model.MediaFiles{}, Playlists: model.Playlists{},
		}

		// The repositories read an empty query as "list everything", which is never what a
		// half-typed search box means.
		typed := strings.TrimSpace(p.StringOr("q", ""))
		q := sanitize.Accents(strings.ToLower(typed))
		if strings.Trim(q, `"* `) != "" {
			filters := searchFilters(p)
			start := time.Now()
			g, gctx := errgroup.WithContext(ctx)
			g.Go(func() error { return searchArtists(gctx, ds, q, searchPage(p, "artist", filters), &res) })
			g.Go(searchInto(gctx, q, searchPage(p, "album", filters), ds.Album().Search, &res.Albums))
			g.Go(searchInto(gctx, q, searchPage(p, "song", filters), ds.MediaFile().Search, &res.Songs))
			g.Go(searchInto(gctx, typed, searchPage(p, "playlist", nil), playlistSearch(ds.Playlist()), &res.Playlists))
			if err := g.Wait(); err != nil {
				// Each keystroke aborts the previous request, so a canceled search is routine.
				if errors.Is(err, context.Canceled) {
					return
				}
				log.Error(ctx, "Error searching", "query", q, "elapsed", time.Since(start), err)
				http.Error(w, err.Error(), http.StatusInternalServerError)
				return
			}
			log.Debug(ctx, "Search completed", "query", q, "artists", len(res.Artists), "albums", len(res.Albums),
				"songs", len(res.Songs), "playlists", len(res.Playlists), "elapsed", time.Since(start))
		}

		w.Header().Set("Content-Type", "application/json")
		if err := json.NewEncoder(w).Encode(res); err != nil {
			log.Error(ctx, "Error encoding search response", err)
		}
	}
}

type searchFunc[S any] = func(context.Context, string, ...model.QueryOptions) (S, error)

func searchInto[S ~[]E, E any](ctx context.Context, q string, page model.QueryOptions, search searchFunc[S], dest *S) func() error {
	return func() error {
		if page.Max == 0 {
			return nil
		}
		found, err := search(ctx, q, page)
		// Leave dest's empty slice in place when nothing matched, so it encodes as [] and not null.
		if err == nil && len(found) > 0 {
			*dest = found
		}
		return err
	}
}

// searchMaxPlaylistCandidates bounds the playlists read for one search, before they are matched.
const searchMaxPlaylistCandidates = 500

// playlistSearch matches the playlists the user can see by name. Playlists have no search index,
// so the database only narrows them to the names containing each word, and the matching proper is
// done here to behave like the rest of the search: every word of the query has to start a word of
// the name ("led" finds "Led Zeppelin mix", not "Untitled"), ignoring case and accents.
func playlistSearch(repo model.PlaylistRepository) searchFunc[model.Playlists] {
	return func(ctx context.Context, q string, options ...model.QueryOptions) (model.Playlists, error) {
		page := options[0]
		var containing And
		for word := range strings.FieldsSeq(q) {
			containing = append(containing, Like{"playlist.name": "%" + word + "%"})
		}
		candidates, err := repo.GetAll(ctx, model.QueryOptions{
			Sort: "name", Filters: containing, Max: searchMaxPlaylistCandidates,
		})
		if err != nil {
			return nil, err
		}
		words := searchWords(q)
		matches := slice.Filter(candidates, func(pls model.Playlist) bool {
			names := searchWords(pls.Name)
			return !slices.ContainsFunc(words, func(word string) bool {
				return !slices.ContainsFunc(names, func(name string) bool { return strings.HasPrefix(name, word) })
			})
		})
		return matches[min(page.Offset, len(matches)):min(page.Offset+page.Max, len(matches))], nil
	}
}

// searchWords splits text into its words, lowercased and with accents folded.
func searchWords(text string) []string {
	return strings.FieldsFunc(sanitize.Accents(strings.ToLower(text)), func(r rune) bool {
		return !unicode.IsLetter(r) && !unicode.IsNumber(r)
	})
}

// searchArtists also loads each artist's genres, which Search leaves out to keep search3 cheap.
func searchArtists(ctx context.Context, ds model.DataStore, q string, page model.QueryOptions, res *searchResponse) error {
	repo := ds.Artist()
	if err := searchInto(ctx, q, page, repo.Search, &res.Artists)(); err != nil {
		return err
	}
	return repo.LoadGenres(ctx, res.Artists)
}
