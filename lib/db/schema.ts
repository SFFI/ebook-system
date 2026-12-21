export const SCHEMA_SQL = `
PRAGMA foreign_keys = ON;

CREATE TABLE IF NOT EXISTS users (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  username TEXT NOT NULL UNIQUE,
  display_name TEXT NOT NULL,
  email TEXT,
  password_hash TEXT NOT NULL,
  role TEXT NOT NULL CHECK (role IN ('ADMIN', 'USER')),
  status TEXT NOT NULL DEFAULT 'ACTIVE' CHECK (status IN ('ACTIVE', 'DISABLED')),
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS sessions (
  id TEXT PRIMARY KEY,
  user_id INTEGER NOT NULL,
  expires_at TEXT NOT NULL,
  created_at TEXT NOT NULL,
  FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE
);

CREATE INDEX IF NOT EXISTS idx_sessions_user_id ON sessions(user_id);
CREATE INDEX IF NOT EXISTS idx_sessions_expires_at ON sessions(expires_at);

CREATE TABLE IF NOT EXISTS categories (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  name TEXT NOT NULL,
  slug TEXT NOT NULL UNIQUE,
  parent_id INTEGER,
  sort_order INTEGER NOT NULL DEFAULT 0,
  description TEXT,
  created_at TEXT NOT NULL,
  FOREIGN KEY (parent_id) REFERENCES categories(id) ON DELETE SET NULL
);

CREATE INDEX IF NOT EXISTS idx_categories_parent_id ON categories(parent_id);

CREATE TABLE IF NOT EXISTS series (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  title TEXT NOT NULL,
  slug TEXT NOT NULL UNIQUE,
  description TEXT,
  cover_path TEXT,
  publisher TEXT,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS books (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  public_id TEXT,
  title TEXT NOT NULL,
  subtitle TEXT,
  author TEXT NOT NULL,
  rating REAL,
  publisher TEXT,
  publish_date TEXT,
  isbn TEXT,
  format TEXT NOT NULL CHECK (format IN ('EPUB', 'TXT', 'PDF', 'MD', 'MOBI', 'AZW3')),
  read_status TEXT NOT NULL DEFAULT 'UNREAD' CHECK (read_status IN ('UNREAD', 'READING', 'READ', 'SHELVED')),
  tags_json TEXT NOT NULL DEFAULT '[]',
  category_id INTEGER,
  series_id INTEGER,
  series_order INTEGER,
  summary TEXT,
  file_path TEXT NOT NULL,
  file_size INTEGER NOT NULL DEFAULT 0,
  file_hash TEXT,
  file_fingerprint TEXT,
  cover_path TEXT,
  cover_source TEXT NOT NULL DEFAULT 'GENERATED' CHECK (cover_source IN ('UPLOAD', 'EPUB', 'GENERATED')),
  visibility TEXT NOT NULL DEFAULT 'PUBLIC' CHECK (visibility IN ('PUBLIC', 'RESTRICTED', 'PRIVATE')),
  uploaded_by INTEGER,
  publish_request_status TEXT NOT NULL DEFAULT 'NONE' CHECK (publish_request_status IN ('NONE', 'PENDING', 'APPROVED', 'REJECTED')),
  publish_requested_by INTEGER,
  publish_requested_at TEXT,
  publish_reviewed_by INTEGER,
  publish_reviewed_at TEXT,
  publish_review_note TEXT,
  share_token TEXT,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  FOREIGN KEY (category_id) REFERENCES categories(id) ON DELETE SET NULL,
  FOREIGN KEY (series_id) REFERENCES series(id) ON DELETE SET NULL,
  FOREIGN KEY (uploaded_by) REFERENCES users(id) ON DELETE SET NULL,
  FOREIGN KEY (publish_requested_by) REFERENCES users(id) ON DELETE SET NULL,
  FOREIGN KEY (publish_reviewed_by) REFERENCES users(id) ON DELETE SET NULL
);

CREATE INDEX IF NOT EXISTS idx_books_category_id ON books(category_id);
CREATE INDEX IF NOT EXISTS idx_books_series_id ON books(series_id);
CREATE INDEX IF NOT EXISTS idx_books_visibility ON books(visibility);
CREATE INDEX IF NOT EXISTS idx_books_format ON books(format);

CREATE TABLE IF NOT EXISTS book_user_access (
  book_id INTEGER NOT NULL,
  user_id INTEGER NOT NULL,
  granted_at TEXT NOT NULL,
  PRIMARY KEY (book_id, user_id),
  FOREIGN KEY (book_id) REFERENCES books(id) ON DELETE CASCADE,
  FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE
);

CREATE INDEX IF NOT EXISTS idx_book_user_access_user_id ON book_user_access(user_id);

CREATE TABLE IF NOT EXISTS shelf_items (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  user_id INTEGER NOT NULL,
  book_id INTEGER NOT NULL,
  status TEXT NOT NULL DEFAULT 'WANT_TO_READ' CHECK (status IN ('WANT_TO_READ', 'READING', 'FINISHED', 'DROPPED')),
  added_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  UNIQUE (user_id, book_id),
  FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE,
  FOREIGN KEY (book_id) REFERENCES books(id) ON DELETE CASCADE
);

CREATE INDEX IF NOT EXISTS idx_shelf_items_user_id ON shelf_items(user_id);

CREATE TABLE IF NOT EXISTS reading_progress (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  user_id INTEGER NOT NULL,
  book_id INTEGER NOT NULL,
  progress_percent INTEGER NOT NULL DEFAULT 0 CHECK (progress_percent >= 0 AND progress_percent <= 100),
  location_json TEXT NOT NULL DEFAULT '{}',
  last_read_at TEXT NOT NULL,
  UNIQUE (user_id, book_id),
  FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE,
  FOREIGN KEY (book_id) REFERENCES books(id) ON DELETE CASCADE
);

CREATE INDEX IF NOT EXISTS idx_reading_progress_user_read ON reading_progress(user_id, last_read_at DESC);

CREATE TABLE IF NOT EXISTS reading_notes (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  user_id INTEGER NOT NULL,
  book_id INTEGER NOT NULL,
  type TEXT NOT NULL CHECK (type IN ('BOOKMARK', 'HIGHLIGHT', 'NOTE')),
  location_json TEXT NOT NULL DEFAULT '{}',
  selected_text TEXT,
  content TEXT NOT NULL,
  color TEXT NOT NULL DEFAULT 'YELLOW' CHECK (color IN ('YELLOW', 'GREEN', 'BLUE', 'PINK')),
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE,
  FOREIGN KEY (book_id) REFERENCES books(id) ON DELETE CASCADE
);

CREATE INDEX IF NOT EXISTS idx_reading_notes_user_book ON reading_notes(user_id, book_id);

CREATE TABLE IF NOT EXISTS app_settings (
  key TEXT PRIMARY KEY,
  value TEXT NOT NULL,
  updated_at TEXT NOT NULL
);
`;
