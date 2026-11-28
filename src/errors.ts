/** A failure an operator can act on. `message` never includes a secret. */
export class FamdmError extends Error {
  readonly code: string;

  constructor(code: string, message: string) {
    super(message);
    this.name = "FamdmError";
    this.code = code;
  }
}
