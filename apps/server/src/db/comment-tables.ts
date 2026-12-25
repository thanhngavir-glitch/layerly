import {
  index,
  jsonb,
  pgTable,
  text,
  timestamp,
  uniqueIndex,
  uuid,
  type AnyPgColumn,
} from 'drizzle-orm/pg-core';

type Column = () => AnyPgColumn;

export type Mention = { id: string; name: string };
/** `comment` is for the person whose work a new thread is about. */
export type CommentNoticeKind = 'mention' | 'reply' | 'comment';

/** What people write in threads. Every kind of thread has a table of its own for it. */
export const commentsTable = (name: string, threadId: Column, userId: Column) =>
  pgTable(
    name,
    {
      id: uuid('id').defaultRandom().primaryKey(),
      threadId: uuid('thread_id').notNull().references(threadId, { onDelete: 'cascade' }),
      authorId: uuid('author_id').notNull().references(userId, { onDelete: 'cascade' }),
      body: text('body').notNull(),
      mentions: jsonb('mentions').$type<Mention[]>().notNull().default([]),
      editedAt: timestamp('edited_at', { withTimezone: true }),
      createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
    },
    (table) => ({ threadIndex: index(`${name}_thread_idx`).on(table.threadId, table.createdAt) }),
  );

/** Who should hear of a comment, at most once each. */
export const commentNoticesTable = (name: string, commentId: Column, userId: Column) =>
  pgTable(
    name,
    {
      id: uuid('id').defaultRandom().primaryKey(),
      userId: uuid('user_id').notNull().references(userId, { onDelete: 'cascade' }),
      commentId: uuid('comment_id').notNull().references(commentId, { onDelete: 'cascade' }),
      kind: text('kind').$type<CommentNoticeKind>().notNull(),
      readAt: timestamp('read_at', { withTimezone: true }),
      createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
    },
    (table) => ({
      onePerComment: uniqueIndex(`${name}_user_comment_unique`).on(table.userId, table.commentId),
      userIndex: index(`${name}_user_idx`).on(table.userId, table.createdAt),
    }),
  );

export type CommentsTable = ReturnType<typeof commentsTable>;
export type CommentNoticesTable = ReturnType<typeof commentNoticesTable>;
