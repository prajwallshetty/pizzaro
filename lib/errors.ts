/** An expected failure with a message that is safe and useful to show the cashier. */
export class AppError extends Error {
  constructor(
    public status: number,
    public code: string,
    message: string,
    public data?: unknown,
  ) {
    super(message)
  }
}
