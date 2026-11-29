package nativeapi

import (
	"context"
	"encoding/json"
	"errors"
	"net/http"
	"net/http/httptest"
	"time"

	"github.com/Masterminds/squirrel"
	"github.com/navidrome/navidrome/conf"
	"github.com/navidrome/navidrome/core/auth"
	"github.com/navidrome/navidrome/db"
	"github.com/navidrome/navidrome/model"
	"github.com/navidrome/navidrome/model/request"
	"github.com/navidrome/navidrome/persistence"
	"github.com/navidrome/navidrome/persistence/persistencetest"
	"github.com/navidrome/navidrome/server"
	"github.com/navidrome/navidrome/utils/req"
	"github.com/navidrome/navidrome/utils/slice"
	. "github.com/onsi/ginkgo/v2"
	. "github.com/onsi/gomega"
)

type failingAlbumSearch struct{ model.AlbumRepository }

func (failingAlbumSearch) Search(context.Context, string, ...model.QueryOptions) (model.Albums, error) {
	return nil, errors.New("search failed")
}

var _ = Describe("Search Endpoint", func() {
	var (
		ctx     context.Context
		userCtx context.Context
		ds      model.DataStore
		router  http.Handler
		token   string
		w       *httptest.ResponseRecorder
	)

	BeforeEach(func() {
		ctx = GinkgoT().Context()
		conf.Update(func(c *conf.Options) {
			c.EnableSharing = false
			c.SessionTimeout = time.Minute
		})
		ds = persistence.New(db.Db())
		auth.Init(ctx, ds)

		user := model.User{ID: "user-1", UserName: "testuser", NewPassword: "testpass"}
		putUsers(ctx, ds, &user)
		userCtx = request.WithUser(ctx, user)

		// Two libraries, both open to the user. Everything named "Led ..." is what the tests look
		// for; library 2 holds one of each type.
		persistencetest.SetLibraries(ctx, ds, "/lib1", "/lib2")
		stats := map[model.Role]model.ArtistStats{model.RoleAlbumArtist: {SongCount: 1, AlbumCount: 1}}
		persistencetest.PutArtists(ctx, ds, 1, model.Artist{ID: "ar-1", Name: "Led Zeppelin"})
		persistencetest.SetArtistStats(ctx, 1, stats, "ar-1")
		persistencetest.PutArtists(ctx, ds, 2, model.Artist{ID: "ar-2", Name: "Led Bib"})
		persistencetest.SetArtistStats(ctx, 2, stats, "ar-2")
		persistencetest.PutAlbums(ctx, ds,
			model.Album{ID: "al-1", Name: "Led Zeppelin IV"},
			model.Album{ID: "al-2", Name: "Led Astray", LibraryID: 2},
			model.Album{ID: "al-3", Name: "Björk Debut"},
		)
		persistencetest.PutMediaFiles(ctx, ds,
			model.MediaFile{ID: "mf-1", Title: "Led Boots"},
			model.MediaFile{ID: "mf-2", Title: "Led Along", LibraryID: 2},
			model.MediaFile{ID: "mf-3", Title: "Whole Lotta Led"},
			model.MediaFile{ID: "mf-4", Title: "Misled"},
		)
		for _, name := range []string{"Best of Led Zeppelin", "Untitled", "LED-lit Björk", "Zeppelin, Led"} {
			Expect(ds.Playlist().Put(userCtx, &model.Playlist{Name: name, OwnerID: user.ID})).To(Succeed())
		}

		router = server.JWTVerifier(newTestRouter(ds, nil, nil, nil))
		var err error
		token, err = auth.CreateToken(&user)
		Expect(err).ToNot(HaveOccurred())
		w = httptest.NewRecorder()
	})

	get := func(path string) searchResponse {
		GinkgoHelper()
		w = httptest.NewRecorder()
		router.ServeHTTP(w, createAuthenticatedRequest("GET", path, nil, token))

		Expect(w.Code).To(Equal(http.StatusOK))
		var res searchResponse
		Expect(json.Unmarshal(w.Body.Bytes(), &res)).To(Succeed())
		return res
	}
	artists := func(res searchResponse) []string {
		return slice.Map(res.Artists, func(a model.Artist) string { return a.ID })
	}
	albums := func(res searchResponse) []string {
		return slice.Map(res.Albums, func(a model.Album) string { return a.ID })
	}
	songs := func(res searchResponse) []string {
		return slice.Map(res.Songs, func(mf model.MediaFile) string { return mf.ID })
	}
	playlists := func(res searchResponse) []string {
		return slice.Map(res.Playlists, func(p model.Playlist) string { return p.Name })
	}

	It("rejects unauthenticated requests", func() {
		router.ServeHTTP(w, createUnauthenticatedRequest("GET", "/search?q=led", nil))
		Expect(w.Code).To(Equal(http.StatusUnauthorized))
	})

	It("returns artists, albums, songs and playlists for a query", func() {
		res := get("/search?q=Led")

		Expect(artists(res)).To(ConsistOf("ar-1", "ar-2"))
		Expect(albums(res)).To(ConsistOf("al-1", "al-2"))
		Expect(songs(res)).To(ConsistOf("mf-1", "mf-2", "mf-3"))
		Expect(playlists(res)).To(HaveLen(3))
	})

	It("finds a name with accents, typed with or without them", func() {
		Expect(albums(get("/search?q=Bj%C3%B6rk"))).To(Equal([]string{"al-3"}))
		Expect(albums(get("/search?q=bjork"))).To(Equal([]string{"al-3"}))
	})

	DescribeTable("returns empty lists, without searching, for a blank query",
		func(path string) {
			get(path)
			Expect(w.Body.String()).To(MatchJSON(`{"artists":[],"albums":[],"songs":[],"playlists":[]}`))
		},
		Entry("missing", "/search"),
		Entry("whitespace", "/search?q=%20%20"),
		Entry("empty quotes, which the repositories read as list-everything", `/search?q=%22%22`),
	)

	It("pages each type separately", func() {
		all := songs(get("/search?q=led&songCount=10"))
		Expect(all).To(HaveLen(3))

		res := get("/search?q=led&songCount=1&songOffset=1")
		Expect(songs(res)).To(Equal(all[1:2]))
		Expect(albums(res)).To(HaveLen(2))
	})

	It("caps the page size, and reads a negative count or offset as 0", func() {
		p := req.Params(httptest.NewRequest("GET", "/search?artistCount=3&artistOffset=6&albumCount=1000&songCount=-1&songOffset=-2", nil))

		Expect(searchPage(p, "artist", nil)).To(Equal(model.QueryOptions{Max: 3, Offset: 6}))
		Expect(searchPage(p, "album", nil).Max).To(Equal(searchMaxCount))
		Expect(searchPage(p, "song", nil)).To(Equal(model.QueryOptions{}))
		Expect(searchPage(p, "playlist", nil).Max).To(Equal(searchDefaultCount))
	})

	It("skips the types asked for with a count of 0", func() {
		res := get("/search?q=led&artistCount=0&albumCount=0")

		Expect(songs(res)).To(HaveLen(3))
		Expect(w.Body.String()).To(ContainSubstring(`"artists":[],"albums":[]`))
	})

	Describe("playlists", func() {
		It("matches names where a word starts with the query, not ones that merely contain it", func() {
			Expect(playlists(get("/search?q=led"))).To(Equal([]string{"Best of Led Zeppelin", "LED-lit Björk", "Zeppelin, Led"}))
		})

		It("needs every word of the query, in any order, ignoring accents", func() {
			Expect(playlists(get("/search?q=zep+led"))).To(Equal([]string{"Best of Led Zeppelin", "Zeppelin, Led"}))
			Expect(playlists(get("/search?q=bj%C3%B6rk"))).To(Equal([]string{"LED-lit Björk"}))
		})

		It("pages the matches", func() {
			Expect(playlists(get("/search?q=led&playlistCount=1&playlistOffset=1"))).To(Equal([]string{"LED-lit Björk"}))
			Expect(playlists(get("/search?q=led&playlistCount=5&playlistOffset=7"))).To(BeEmpty())
		})

		It("skips them with a count of 0", func() {
			Expect(get("/search?q=led&playlistCount=0").Playlists).To(BeEmpty())
		})

		It("leaves out the playlists of other users", func() {
			other := model.User{ID: "user-2", UserName: "other", NewPassword: "testpass"}
			putUsers(ctx, ds, &other)
			Expect(ds.Playlist().Put(request.WithUser(ctx, other), &model.Playlist{Name: "Led private", OwnerID: other.ID})).To(Succeed())

			Expect(playlists(get("/search?q=led"))).ToNot(ContainElement("Led private"))
		})
	})

	Describe("narrowing to a subset of the library", func() {
		DescribeTable("builds the filter from the request flags",
			func(params string, filter squirrel.Sqlizer) {
				p := req.Params(httptest.NewRequest("GET", "/search?q=led&"+params, nil))
				Expect(searchFilters(p)).To(Equal(filter))
			},
			Entry("favourites", "starred=true", squirrel.Eq{"starred": true}),
			Entry("rated", "has_rating=true", squirrel.Gt{"rating": 0}),
			Entry("played", "recently_played=true", squirrel.Gt{"play_count": 0}),
			Entry("libraries", "library_id=1&library_id=3", squirrel.Eq{"library_id": []int{1, 3}}),
			Entry("several at once, with libraries", "starred=true&library_id=2&has_rating=true", squirrel.And{
				squirrel.Eq{"library_id": []int{2}}, squirrel.Gt{"rating": 0}, squirrel.Eq{"starred": true},
			}),
		)

		It("has no filter when no flag is on", func() {
			p := req.Params(httptest.NewRequest("GET", "/search?q=led&starred=false", nil))
			Expect(searchFilters(p)).To(BeNil())
		})

		It("returns only the user's favourites", func() {
			Expect(ds.Album().SetStar(userCtx, true, "al-1")).To(Succeed())

			res := get("/search?q=led&starred=true")
			Expect(albums(res)).To(Equal([]string{"al-1"}))
			Expect(artists(res)).To(BeEmpty())
			Expect(songs(res)).To(BeEmpty())
		})

		It("returns only what the user rated", func() {
			Expect(ds.MediaFile().SetRating(userCtx, 4, "mf-3")).To(Succeed())

			res := get("/search?q=led&has_rating=true")
			Expect(songs(res)).To(Equal([]string{"mf-3"}))
			Expect(albums(res)).To(BeEmpty())
		})

		It("returns only what the user played, within the requested libraries", func() {
			Expect(ds.Artist().IncPlayCount(userCtx, "ar-1", time.Now())).To(Succeed())
			Expect(ds.Artist().IncPlayCount(userCtx, "ar-2", time.Now())).To(Succeed())

			Expect(artists(get("/search?q=led&recently_played=true"))).To(ConsistOf("ar-1", "ar-2"))
			Expect(artists(get("/search?q=led&recently_played=true&library_id=2"))).To(Equal([]string{"ar-2"}))
		})

		It("restricts the search to the requested libraries", func() {
			res := get("/search?q=led&library_id=2")

			Expect(artists(res)).To(Equal([]string{"ar-2"}))
			Expect(albums(res)).To(Equal([]string{"al-2"}))
			Expect(songs(res)).To(Equal([]string{"mf-2"}))
		})
	})

	It("fails when a search fails", func() {
		failing := persistencetest.Stub(ds, persistencetest.Repos{
			Album: func(repo model.AlbumRepository) model.AlbumRepository { return failingAlbumSearch{repo} },
		})
		router = server.JWTVerifier(newTestRouter(failing, nil, nil, nil))

		router.ServeHTTP(w, createAuthenticatedRequest("GET", "/search?q=led", nil, token))

		Expect(w.Code).To(Equal(http.StatusInternalServerError))
	})
})
