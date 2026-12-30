export class RecordError extends Error {
  constructor(message) { super(message); this.name = new.target.name; }
}
export class RecordNotFoundError extends RecordError {}
export class RecordPreconditionFailedError extends RecordError {}
