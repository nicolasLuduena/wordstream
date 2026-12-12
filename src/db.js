// Tiny IndexedDB wrapper. Book metadata and book text live in separate stores
// so the library can be listed without loading every book's text.

const DB_NAME = 'wordstream'; // original name; kept so existing libraries survive the rename to Readrail
const VERSION = 1;
let dbPromise;

function open() {
  if (!dbPromise) {
    dbPromise = new Promise((resolve, reject) => {
      const req = indexedDB.open(DB_NAME, VERSION);
      req.onupgradeneeded = () => {
        const db = req.result;
        if (!db.objectStoreNames.contains('books')) db.createObjectStore('books', { keyPath: 'id' });
        if (!db.objectStoreNames.contains('content')) db.createObjectStore('content', { keyPath: 'id' });
      };
      req.onsuccess = () => resolve(req.result);
      req.onerror = () => reject(req.error);
      req.onblocked = () => reject(new Error('Close other Readrail tabs and reload.'));
    });
  }
  return dbPromise;
}

function tx(stores, mode, fn) {
  return open().then((db) => new Promise((resolve, reject) => {
    const t = db.transaction(stores, mode);
    let result;
    Promise.resolve(fn(t)).then((r) => { result = r; }, reject);
    t.oncomplete = () => resolve(result);
    t.onerror = () => reject(t.error);
    t.onabort = () => reject(t.error || new Error('Storage transaction aborted'));
  }));
}

const req2p = (req) => new Promise((resolve, reject) => {
  req.onsuccess = () => resolve(req.result);
  req.onerror = () => reject(req.error);
});

export const listBooks = () =>
  tx(['books'], 'readonly', (t) => req2p(t.objectStore('books').getAll()));

export const getBook = (id) =>
  tx(['books'], 'readonly', (t) => req2p(t.objectStore('books').get(id)));

export const getContent = (id) =>
  tx(['content'], 'readonly', (t) => req2p(t.objectStore('content').get(id)));

export const addBook = (book, content) =>
  tx(['books', 'content'], 'readwrite', (t) => {
    t.objectStore('books').put(book);
    t.objectStore('content').put({ id: book.id, ...content });
  });

export const updateBook = (id, patch) =>
  tx(['books'], 'readwrite', (t) => {
    const store = t.objectStore('books');
    const req = store.get(id);
    // put() inside the success callback keeps the transaction alive on every browser
    req.onsuccess = () => { if (req.result) store.put({ ...req.result, ...patch }); };
  });

export const deleteBook = (id) =>
  tx(['books', 'content'], 'readwrite', (t) => {
    t.objectStore('books').delete(id);
    t.objectStore('content').delete(id);
  });
