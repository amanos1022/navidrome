export const defaultRowsPerPageOptions = [15, 25, 50, 100, 150, 200]

// Offered next to the grid-shaped options wherever albums are paged, for people who prefer
// scrolling a long page over paging. Kept modest: a page of 1000 covers froze the browser.
export const largeRowsPerPageOptions = [100, 150, 200]

const key = (resource) => `perPage.${resource}`

export const getStoredPerPage = (resource, options, fallback = options[0]) => {
  const stored = parseInt(localStorage.getItem(key(resource)), 10)
  return options.includes(stored) ? stored : fallback
}

export const setStoredPerPage = (resource, perPage) =>
  localStorage.setItem(key(resource), String(perPage))
