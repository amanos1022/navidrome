package nativeapi

import (
	"context"
	"encoding/json"
	"net/http"
	"net/http/httptest"
	"time"

	"github.com/navidrome/navidrome/conf"
	"github.com/navidrome/navidrome/core/auth"
	"github.com/navidrome/navidrome/db"
	"github.com/navidrome/navidrome/model"
	"github.com/navidrome/navidrome/persistence"
	"github.com/navidrome/navidrome/server"
	"github.com/navidrome/navidrome/utils/slice"
	. "github.com/onsi/ginkgo/v2"
	. "github.com/onsi/gomega"
)

var _ = Describe("Folder Endpoint", func() {
	var (
		ctx    context.Context
		ds     model.DataStore
		router http.Handler
		token  string
		rock   *model.Folder
		led    *model.Folder
	)

	BeforeEach(func() {
		ctx = GinkgoT().Context()
		conf.Update(func(c *conf.Options) {
			c.EnableSharing = false
			c.SessionTimeout = time.Minute
		})
		ds = persistence.New(db.Db())
		auth.Init(ctx, ds)

		user := model.User{ID: "user-1", UserName: "testuser", NewPassword: "testpass", IsAdmin: true}
		putUsers(ctx, ds, &user)

		lib, err := ds.Library().Get(ctx, model.DefaultLibraryID)
		Expect(err).ToNot(HaveOccurred())
		rock = model.NewFolder(*lib, "Rock")
		led = model.NewFolder(*lib, "Rock/Led Zeppelin")
		gone := model.NewFolder(*lib, "Gone")
		gone.Missing = true
		for _, folder := range []*model.Folder{rock, led, model.NewFolder(*lib, "Jazz"), gone} {
			Expect(ds.Folder().Put(ctx, folder)).To(Succeed())
		}

		router = server.JWTVerifier(newTestRouter(ds, nil, nil, nil))
		token, err = auth.CreateToken(&user)
		Expect(err).ToNot(HaveOccurred())
	})

	list := func(path string) []string {
		GinkgoHelper()
		w := httptest.NewRecorder()
		router.ServeHTTP(w, createAuthenticatedRequest("GET", path, nil, token))
		Expect(w.Code).To(Equal(http.StatusOK))
		var folders []model.Folder
		Expect(json.Unmarshal(w.Body.Bytes(), &folders)).To(Succeed())
		return slice.Map(folders, func(f model.Folder) string { return f.Name })
	}

	It("lists the top-level folders for parent_id=root, without the missing ones", func() {
		Expect(list("/folder?parent_id=root&_sort=name&_order=ASC")).To(Equal([]string{"Jazz", "Rock"}))
	})

	It("lists the folders inside a folder", func() {
		Expect(list("/folder?parent_id=" + rock.ID)).To(Equal([]string{"Led Zeppelin"}))
	})

	It("lists the missing folders when asked", func() {
		Expect(list("/folder?parent_id=root&missing=true")).To(Equal([]string{"Gone"}))
	})

	It("returns a folder with the fields the file browser walks up by", func() {
		w := httptest.NewRecorder()
		router.ServeHTTP(w, createAuthenticatedRequest("GET", "/folder/"+led.ID, nil, token))

		Expect(w.Code).To(Equal(http.StatusOK))
		var folder map[string]any
		Expect(json.Unmarshal(w.Body.Bytes(), &folder)).To(Succeed())
		Expect(folder).To(HaveKeyWithValue("id", led.ID))
		Expect(folder).To(HaveKeyWithValue("name", "Led Zeppelin"))
		Expect(folder).To(HaveKeyWithValue("path", "Rock"))
		Expect(folder).To(HaveKeyWithValue("parentId", rock.ID))
		Expect(folder).ToNot(HaveKey("hash"))
	})

	It("is read-only", func() {
		w := httptest.NewRecorder()
		router.ServeHTTP(w, createAuthenticatedRequest("DELETE", "/folder/"+led.ID, nil, token))
		Expect(w.Code).To(Equal(http.StatusMethodNotAllowed))
	})
})
