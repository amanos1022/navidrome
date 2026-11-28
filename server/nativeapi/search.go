package nativeapi

import (
	"context"
	"encoding/json"
	"errors"
	"net/http"
	"strings"
	"time"

	. "github.com/Masterminds/squirrel"
	"github.com/deluan/sanitize"
	"github.com/go-chi/chi/v5"
	"github.com/navidrome/navidrome/log"
	"github.com/navidrome/navidrome/model"
	"github.com/navidrome/navidrome/utils/req"
	"golang.org/x/sync/errgroup"
)

const (
	searchDefaultCount = 6
	searchMaxCount     = 100
)

type searchResponse struct {
	Artists model.Artists    `json:"artists"`
	Albums  model.Albums     `json:"albums"`
	Songs   model.MediaFiles `json:"songs"`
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

// search backs the UI's search-as-you-type: artists, albums and songs matching q in one round
// trip, each ranked by the same engine as Subsonic's search3 (see persistence/sql_search.go).
func search(ds model.DataStore) http.HandlerFunc {
	return func(w http.ResponseWriter, r *http.Request) {
		ctx := r.Context()
		p := req.Params(r)
		res := searchResponse{Artists: model.Artists{}, Albums: model.Albums{}, Songs: model.MediaFiles{}}

		// The repositories read an empty query as "list everything", which is never what a
		// half-typed search box means.
		q := sanitize.Accents(strings.ToLower(strings.TrimSpace(p.StringOr("q", ""))))
		if strings.Trim(q, `"* `) != "" {
			var filters Sqlizer
			if libraryIDs, _ := p.Ints("library_id"); len(libraryIDs) > 0 {
				filters = Eq{"library_id": libraryIDs}
			}
			start := time.Now()
			g, gctx := errgroup.WithContext(ctx)
			g.Go(func() error { return searchArtists(gctx, ds, q, searchPage(p, "artist", filters), &res) })
			g.Go(searchInto(q, searchPage(p, "album", filters), ds.Album(gctx).Search, &res.Albums))
			g.Go(searchInto(q, searchPage(p, "song", filters), ds.MediaFile(gctx).Search, &res.Songs))
			if err := g.Wait(); err != nil {
				// Each keystroke aborts the previous request, so a canceled search is routine.
				if errors.Is(err, context.Canceled) {
					return
				}
				log.Error(ctx, "Error searching", "query", q, "elapsed", time.Since(start), err)
				http.Error(w, err.Error(), http.StatusInternalServerError)
				return
			}
			log.Debug(ctx, "Search completed", "query", q, "artists", len(res.Artists),
				"albums", len(res.Albums), "songs", len(res.Songs), "elapsed", time.Since(start))
		}

		w.Header().Set("Content-Type", "application/json")
		if err := json.NewEncoder(w).Encode(res); err != nil {
			log.Error(ctx, "Error encoding search response", err)
		}
	}
}

func searchInto[S ~[]E, E any](q string, page model.QueryOptions, search func(string, ...model.QueryOptions) (S, error), dest *S) func() error {
	return func() error {
		if page.Max == 0 {
			return nil
		}
		found, err := search(q, page)
		// Leave dest's empty slice in place when nothing matched, so it encodes as [] and not null.
		if err == nil && len(found) > 0 {
			*dest = found
		}
		return err
	}
}

// searchArtists also loads each artist's genres, which Search leaves out to keep search3 cheap.
func searchArtists(ctx context.Context, ds model.DataStore, q string, page model.QueryOptions, res *searchResponse) error {
	repo := ds.Artist(ctx)
	if err := searchInto(q, page, repo.Search, &res.Artists)(); err != nil {
		return err
	}
	return repo.LoadGenres(res.Artists)
}
