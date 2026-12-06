export class HttpError extends Error {
  constructor(
    public readonly statusCode: number,
    message: string,
    public readonly extras?: Record<string, unknown>,
  ) {
    super(message);
    this.name = 'HttpError';
  }
}
