package nativeapi

import (
	"encoding/json"
	"net/http"
	"net/http/httptest"
	"time"

	"github.com/Masterminds/squirrel"
	"github.com/navidrome/navidrome/conf"
	"github.com/navidrome/navidrome/conf/configtest"
	"github.com/navidrome/navidrome/consts"
	"github.com/navidrome/navidrome/core/auth"
	"github.com/navidrome/navidrome/model"
	"github.com/navidrome/navidrome/server"
	"github.com/navidrome/navidrome/tests"
	. "github.com/onsi/ginkgo/v2"
	. "github.com/onsi/gomega"
)

var _ = Describe("Search Endpoint", func() {
	var (
		router     http.Handler
		artistRepo *tests.MockArtistRepo
		albumRepo  *tests.MockAlbumRepo
		mfRepo     *tests.MockMediaFileRepo
		w          *httptest.ResponseRecorder
		testUser   model.User
	)

	BeforeEach(func() {
		DeferCleanup(configtest.SetupConfig())
		conf.Server.EnableSharing = false
		conf.Server.SessionTimeout = time.Minute

		artistRepo = tests.CreateMockArtistRepo()
		albumRepo = tests.CreateMockAlbumRepo()
		mfRepo = tests.CreateMockMediaFileRepo()
		userRepo := tests.CreateMockUserRepo()
		ds := &tests.MockDataStore{
			MockedArtist:    artistRepo,
			MockedAlbum:     albumRepo,
			MockedMediaFile: mfRepo,
			MockedUser:      userRepo,
			MockedProperty:  &tests.MockedPropertyRepo{},
		}
		auth.Init(ds)

		testUser = model.User{ID: "user-1", UserName: "testuser", NewPassword: "testpass"}
		Expect(userRepo.Put(&testUser)).To(Succeed())

		artistRepo.SetData(model.Artists{{ID: "ar-1", Name: "Led Zeppelin"}})
		albumRepo.SetData(model.Albums{{ID: "al-1", Name: "Led Zeppelin IV"}})
		mfRepo.SetData(model.MediaFiles{{ID: "mf-1", Title: "Black Dog"}})

		nativeRouter := New(ds, nil, nil, nil, tests.NewMockLibraryService(), tests.NewMockUserService(), nil, nil, nil, nil)
		router = server.JWTVerifier(nativeRouter)
		w = httptest.NewRecorder()
	})

	get := func(path string) searchResponse {
		req := httptest.NewRequest("GET", path, nil)
		token, err := auth.CreateToken(&testUser)
		Expect(err).ToNot(HaveOccurred())
		req.Header.Set(consts.UIAuthorizationHeader, "Bearer "+token)
		router.ServeHTTP(w, req)

		Expect(w.Code).To(Equal(http.StatusOK))
		var res searchResponse
		Expect(json.Unmarshal(w.Body.Bytes(), &res)).To(Succeed())
		return res
	}

	It("rejects unauthenticated requests", func() {
		router.ServeHTTP(w, httptest.NewRequest("GET", "/search?q=led", nil))
		Expect(w.Code).To(Equal(http.StatusUnauthorized))
	})

	It("returns artists, albums and songs for a query", func() {
		res := get("/search?q=Led")

		Expect(res.Artists).To(HaveLen(1))
		Expect(res.Artists[0].Name).To(Equal("Led Zeppelin"))
		Expect(res.Albums).To(HaveLen(1))
		Expect(res.Albums[0].Name).To(Equal("Led Zeppelin IV"))
		Expect(res.Songs).To(HaveLen(1))
		Expect(res.Songs[0].Title).To(Equal("Black Dog"))
		Expect(albumRepo.SearchQuery).To(Equal("led"))
	})

	It("folds accents out of the query", func() {
		get("/search?q=Bj%C3%B6rk")
		Expect(albumRepo.SearchQuery).To(Equal("bjork"))
	})

	DescribeTable("returns empty lists, without searching, for a blank query",
		func(path string) {
			get(path)
			Expect(w.Body.String()).To(MatchJSON(`{"artists":[],"albums":[],"songs":[]}`))
			Expect(albumRepo.SearchQuery).To(BeEmpty())
		},
		Entry("missing", "/search"),
		Entry("whitespace", "/search?q=%20%20"),
		Entry("empty quotes, which the repositories read as list-everything", `/search?q=%22%22`),
	)

	It("pages each type separately, capping the page size", func() {
		get("/search?q=led&artistCount=3&artistOffset=6&albumCount=1000&songCount=9&songOffset=-2")

		Expect(artistRepo.Options.Max).To(Equal(3))
		Expect(artistRepo.Options.Offset).To(Equal(6))
		Expect(albumRepo.Options.Max).To(Equal(searchMaxCount))
		Expect(mfRepo.Options.Max).To(Equal(9))
		Expect(mfRepo.Options.Offset).To(Equal(0))
	})

	It("skips the types asked for with a count of 0", func() {
		res := get("/search?q=led&artistCount=0&albumCount=0")

		Expect(res.Songs).To(HaveLen(1))
		Expect(w.Body.String()).To(ContainSubstring(`"artists":[],"albums":[]`))
		Expect(albumRepo.SearchQuery).To(BeEmpty())
	})

	It("restricts the search to the requested libraries", func() {
		get("/search?q=led&library_id=1&library_id=3")

		filter := squirrel.Eq{"library_id": []int{1, 3}}
		Expect(artistRepo.Options.Filters).To(Equal(filter))
		Expect(albumRepo.Options.Filters).To(Equal(filter))
		Expect(mfRepo.Options.Filters).To(Equal(filter))
	})

	It("fails when a search fails", func() {
		albumRepo.SetError(true)
		req := httptest.NewRequest("GET", "/search?q=led", nil)
		token, err := auth.CreateToken(&testUser)
		Expect(err).ToNot(HaveOccurred())
		req.Header.Set(consts.UIAuthorizationHeader, "Bearer "+token)
		router.ServeHTTP(w, req)

		Expect(w.Code).To(Equal(http.StatusInternalServerError))
	})
})
