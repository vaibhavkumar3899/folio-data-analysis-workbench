export class DatabasePersistenceError extends Error {
  readonly statusCode = 503;
  readonly causeMessage?: string;

  constructor(operation: string, causeMessage?: string) {
    super(`Persistent database operation failed (${operation}).`);
    this.name = 'DatabasePersistenceError';
    this.causeMessage = causeMessage;
  }
}

export function assertDbSuccess<T>(
  result: { data: T; error: { message: string; code?: string } | null },
  operation: string
): T {
  if (result.error) {
    throw new DatabasePersistenceError(operation, result.error.message);
  }
  return result.data;
}

export function assertDbRow<T>(
  result: { data: T | null; error: { message: string; code?: string } | null },
  operation: string
): T {
  if (result.error) {
    throw new DatabasePersistenceError(operation, result.error.message);
  }
  if (result.data === null || result.data === undefined) {
    throw new DatabasePersistenceError(operation, 'Expected row was not returned.');
  }
  return result.data;
}

export function isUniqueViolationError(error: { code?: string; message?: string } | null | undefined): boolean {
  if (!error) return false;
  if (error.code === '23505') return true;
  return /duplicate key|unique constraint/i.test(error.message || '');
}
