export type UserRole = "ADMIN" | "USER";
export type UserStatus = "ACTIVE" | "DISABLED";
export type BookFormat = "EPUB" | "TXT" | "PDF" | "MD" | "MOBI" | "AZW3";
export type BookReadStatus = "UNREAD" | "READING" | "READ" | "SHELVED";
export type BookVisibility = "PUBLIC" | "RESTRICTED" | "PRIVATE";
export type PublishRequestStatus = "NONE" | "PENDING" | "APPROVED" | "REJECTED";
export type CoverSource = "UPLOAD" | "EPUB" | "GENERATED";
export type ShelfStatus = "WANT_TO_READ" | "READING" | "FINISHED" | "DROPPED";
export type NoteType = "BOOKMARK" | "HIGHLIGHT" | "NOTE";
export type NoteColor = "YELLOW" | "GREEN" | "BLUE" | "PINK";

export interface UserRecord {
  id: number;
  username: string;
  display_name: string;
  email: string | null;
  password_hash: string;
  role: UserRole;
  status: UserStatus;
  created_at: string;
  updated_at: string;
}

export interface PublicUser {
  id: number;
  username: string;
  displayName: string;
  email: string | null;
  role: UserRole;
  status: UserStatus;
  createdAt: string;
  updatedAt: string;
}

export interface CategoryRecord {
  id: number;
  name: string;
  slug: string;
  parent_id: number | null;
  sort_order: number;
  description: string | null;
  created_at: string;
}

export interface CategoryTreeNode {
  id: number;
  name: string;
  slug: string;
  parentId: number | null;
  sortOrder: number;
  description: string | null;
  bookCount: number;
  children: CategoryTreeNode[];
}

export interface SeriesRecord {
  id: number;
  title: string;
  slug: string;
  description: string | null;
  cover_path: string | null;
  publisher: string | null;
  created_at: string;
  updated_at: string;
}

export interface BookRecord {
  id: number;
  public_id: string;
  title: string;
  subtitle: string | null;
  author: string;
  rating: number | null;
  publisher: string | null;
  publish_date: string | null;
  isbn: string | null;
  format: BookFormat;
  read_status: BookReadStatus;
  tags_json: string;
  category_id: number | null;
  series_id: number | null;
  series_order: number | null;
  summary: string | null;
  file_path: string;
  file_size: number;
  file_hash: string | null;
  file_fingerprint: string | null;
  cover_path: string | null;
  cover_source: CoverSource;
  visibility: BookVisibility;
  uploaded_by: number | null;
  publish_request_status: PublishRequestStatus;
  publish_requested_by: number | null;
  publish_requested_at: string | null;
  publish_reviewed_by: number | null;
  publish_reviewed_at: string | null;
  publish_review_note: string | null;
  share_token: string | null;
  created_at: string;
  updated_at: string;
}

export interface BookItem {
  id: number;
  publicId: string;
  title: string;
  subtitle: string | null;
  author: string;
  rating: number | null;
  publisher: string | null;
  publishDate: string | null;
  isbn: string | null;
  format: BookFormat;
  readStatus: BookReadStatus;
  tags: string[];
  categoryId: number | null;
  categoryName: string | null;
  seriesId: number | null;
  seriesTitle: string | null;
  seriesOrder: number | null;
  summary: string | null;
  fileSize: number;
  filePath?: string;
  fileHash?: string | null;
  uploadedBy?: number | null;
  uploaderName?: string | null;
  coverUrl: string | null;
  coverSource: CoverSource;
  visibility: BookVisibility;
  publishRequestStatus?: PublishRequestStatus;
  publishRequestedAt?: string | null;
  publishReviewedAt?: string | null;
  publishReviewNote?: string | null;
  allowedUserCount?: number;
  isOnShelf?: boolean;
  shelfStatus?: ShelfStatus | null;
  progressPercent?: number;
  lastReadAt?: string | null;
  createdAt: string;
  updatedAt: string;
}

export interface ReadingLocation {
  chapterIndex?: number;
  chapterId?: string;
  scrollRatio?: number;
  pageNumber?: number;
  totalPages?: number;
  lastChapterTitle?: string;
}

export interface ShelfItemRecord {
  id: number;
  user_id: number;
  book_id: number;
  status: ShelfStatus;
  added_at: string;
  updated_at: string;
}

export interface ReadingProgressRecord {
  id: number;
  user_id: number;
  book_id: number;
  progress_percent: number;
  location_json: string;
  last_read_at: string;
}

export interface ReadingNoteRecord {
  id: number;
  user_id: number;
  book_id: number;
  type: NoteType;
  location_json: string;
  selected_text: string | null;
  content: string;
  color: NoteColor;
  created_at: string;
  updated_at: string;
}

export interface ReadingNoteItem {
  id: number;
  bookId: number;
  bookPublicId?: string;
  bookTitle?: string;
  bookAuthor?: string;
  type: NoteType;
  location: ReadingLocation;
  selectedText: string | null;
  content: string;
  color: NoteColor;
  createdAt: string;
  updatedAt: string;
}

export interface ParsedEbookMetadata {
  title?: string;
  author?: string;
  summary?: string;
  publisher?: string;
  publishDate?: string;
  isbn?: string;
  coverBuffer?: Buffer;
  coverExt?: string;
}

export interface EbookChapter {
  index: number;
  id: string;
  title: string;
  html: string;
  text?: string;
}

export interface ParsedEbookContent {
  format: BookFormat;
  title: string;
  author: string;
  chapters: EbookChapter[];
  toc: { id: string; title: string; index: number }[];
  rawMarkdown?: string;
  totalPages?: number;
  lazyChapters?: boolean;
  metadata?: ParsedEbookMetadata;
}

export const BOOK_FORMATS: BookFormat[] = ["EPUB", "TXT", "PDF", "MD", "MOBI", "AZW3"];
export const BOOK_READ_STATUSES: BookReadStatus[] = [
  "UNREAD",
  "READING",
  "READ",
  "SHELVED",
];
export const BOOK_VISIBILITIES: BookVisibility[] = [
  "PUBLIC",
  "RESTRICTED",
  "PRIVATE",
];
export const PUBLISH_REQUEST_STATUSES: PublishRequestStatus[] = [
  "NONE",
  "PENDING",
  "APPROVED",
  "REJECTED",
];
export const SHELF_STATUSES: ShelfStatus[] = [
  "WANT_TO_READ",
  "READING",
  "FINISHED",
  "DROPPED",
];
export const NOTE_TYPES: NoteType[] = ["BOOKMARK", "HIGHLIGHT", "NOTE"];
export const NOTE_COLORS: NoteColor[] = ["YELLOW", "GREEN", "BLUE", "PINK"];
