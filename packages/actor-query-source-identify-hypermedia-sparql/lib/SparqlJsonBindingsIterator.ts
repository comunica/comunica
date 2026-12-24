import { AsyncIterator } from 'asynciterator';

/**
 * An iterator over the solutions of a SPARQL JSON results stream.
 *
 * Instead of tokenizing the whole response, this only searches for the end of the last complete solution in each chunk,
 * so that all solutions before it can be parsed at once by the native JSON parser.
 * This end is guessed first, as scanning is slower than parsing, and the parser fails if the guess is wrong.
 * Chunks are parsed once their solutions are read.
 */
export class SparqlJsonBindingsIterator<T> extends AsyncIterator<T> {
  private readonly stream: NodeJS.ReadableStream;
  private readonly options: ISparqlJsonBindingsIteratorOptions<T>;

  // Byte order marks are kept, as each chunk may be decoded separately
  private readonly decoder = new TextDecoder('utf-8', { ignoreBOM: true });
  private readonly chunks: (Uint8Array | string)[] = [];
  private streamEnded = false;

  private state: 'head' | 'solutions' | 'tail' = 'head';
  private head = '';
  /**
   * The received text that was not parsed yet.
   */
  private text = '';
  /**
   * The position in the text up to where solutions were searched, and the nesting depth at that position.
   */
  private position = 0;
  private depth = 0;
  private guessEnds = true;

  private solutions: SparqlJsonSolution[] = [];
  private solutionIndex = 0;

  /**
   * @param stream A stream with a SPARQL JSON results document.
   * @param options The options of this iterator.
   */
  public constructor(stream: NodeJS.ReadableStream, options: ISparqlJsonBindingsIteratorOptions<T>) {
    super();
    this.stream = stream;
    this.options = options;
    stream.on('error', (error: Error) => this.destroy(error));
    stream.on('data', (chunk: Uint8Array | string) => {
      if (!this.done) {
        this.chunks.push(chunk);
        this.readable = true;
      }
    });
    stream.on('end', () => {
      this.streamEnded = true;
      if (this.isExhausted()) {
        this.finish();
      }
    });
  }

  public override read(): T | null {
    if (this.done) {
      return null;
    }
    try {
      while (this.solutionIndex === this.solutions.length) {
        const chunk = this.chunks.shift();
        if (chunk === undefined) {
          this.readable = false;
          if (this.streamEnded) {
            this.finish();
          }
          return null;
        }
        this.solutions = this.parseChunk(chunk);
        this.solutionIndex = 0;
      }
      return this.options.map(this.solutions[this.solutionIndex++]);
    } catch (error: unknown) {
      this.destroy(<Error> error);
      return null;
    }
  }

  protected override _end(destroy?: boolean): void {
    super._end(destroy);
    this.chunks.length = 0;
    this.solutions = [];
    this.solutionIndex = 0;
    if (!this.streamEnded) {
      this.streamEnded = true;
      this.options.onAbort();
    }
  }

  protected isExhausted(): boolean {
    return this.chunks.length === 0 && this.solutionIndex === this.solutions.length;
  }

  /**
   * End this iterator after all solutions have been read, if the response was a complete document or empty.
   */
  protected finish(): void {
    const remaining = `${this.head}${this.text}`;
    try {
      if (remaining.trim().length > 0) {
        this.validateVersion(JSON.parse(remaining));
      }
    } catch (error: unknown) {
      this.destroy(<Error> error);
      return;
    }
    this.close();
  }

  /**
   * Parse the solutions that are completed by the given chunk.
   * @param chunk The next chunk of the response.
   */
  protected parseChunk(chunk: Uint8Array | string): SparqlJsonSolution[] {
    // Decoding as a stream is slower, and only needed if the chunk may end within a character
    this.text += typeof chunk === 'string' ? chunk : this.decoder.decode(chunk, { stream: chunk.at(-1)! > 127 });
    if (this.state === 'head') {
      this.parseHead();
    }
    return this.state === 'solutions' ? this.parseSolutions() : [];
  }

  /**
   * Skip everything up to the start of the solutions, if these have been reached.
   */
  protected parseHead(): void {
    for (const match of this.text.matchAll(/"bindings"\s*:\s*\[/gu)) {
      const end = match.index + match[0].length;
      const head = this.text.slice(0, end);
      let document: ISparqlJsonDocument;
      try {
        document = JSON.parse(`${head}]}}`);
      } catch {
        continue;
      }
      if (Array.isArray(document.results?.bindings)) {
        this.validateVersion(document);
        this.head = head;
        this.text = this.text.slice(end);
        this.state = 'solutions';
        return;
      }
    }
  }

  /**
   * Parse all complete solutions in the current text, and only keep the text after them.
   */
  protected parseSolutions(): SparqlJsonSolution[] {
    let solutions: SparqlJsonSolution[] = [];
    if (this.guessEnds) {
      try {
        solutions = this.consumeSolutions(SparqlJsonBindingsIterator.guessSolutionsEnd(this.text));
      } catch {
        this.guessEnds = false;
      }
    }
    // After a correct guess, this usually only scans the start of an incomplete solution
    return this.state === 'solutions' ?
        [ ...solutions, ...this.consumeSolutions(this.findSolutionsEnd()) ] :
      solutions;
  }

  /**
   * Parse all solutions up to the given position in the current text, and only keep the text after it.
   * @param end The end position of a solution, or 0.
   */
  protected consumeSolutions(end: number): SparqlJsonSolution[] {
    const solutions = JSON.parse(`[${this.text.slice(0, end).replace(/^\s*,/u, '')}]`);
    if (this.text.codePointAt(end) === CHAR_SQUARE_CLOSE) {
      this.state = 'tail';
    }
    if (end > 0) {
      this.text = this.text.slice(end);
      this.position = 0;
      this.depth = 0;
    }
    return solutions;
  }

  /**
   * Guess the end position of the last complete solution, without considering that braces may occur in strings.
   * @param text A text that starts between two solutions.
   * @return The end position, or 0 if there likely is no complete solution.
   */
  protected static guessSolutionsEnd(text: string): number {
    const arrayEnd = text.lastIndexOf(']');
    if (arrayEnd > 0 && /^\]\s*\}\s*\}\s*$/u.test(text.slice(arrayEnd))) {
      return arrayEnd;
    }
    // Solutions that are not empty end with the closing brace of a term and their own closing brace
    let end = text.lastIndexOf('}');
    while (end > 0) {
      const previous = text.lastIndexOf('}', end - 1);
      if (previous >= 0 && text.slice(previous + 1, end).trim().length === 0) {
        return end + 1;
      }
      end = previous;
    }
    return 0;
  }

  /**
   * Find the end position of the last complete solution, or of all solutions if the end of these was received.
   * @return The end position, or 0 if there is no complete solution.
   */
  protected findSolutionsEnd(): number {
    const text = this.text;
    let end = 0;
    for (; this.position < text.length; this.position++) {
      switch (text.codePointAt(this.position)!) {
        case CHAR_QUOTE: {
          const stringEnd = SparqlJsonBindingsIterator.findStringEnd(text, this.position);
          if (stringEnd < 0) {
            return end;
          }
          this.position = stringEnd;
          break;
        }
        case CHAR_CURLY_OPEN:
        case CHAR_SQUARE_OPEN:
          this.depth++;
          break;
        case CHAR_CURLY_CLOSE:
          if (--this.depth === 0) {
            end = this.position + 1;
          }
          break;
        case CHAR_SQUARE_CLOSE:
          if (this.depth-- === 0) {
            return this.position;
          }
          break;
      }
    }
    return end;
  }

  /**
   * Find the closing quote of a JSON string.
   * @param text A text.
   * @param start The position of the opening quote.
   * @return The position of the closing quote, or -1 if the string is not complete.
   */
  protected static findStringEnd(text: string, start: number): number {
    let end = start;
    let escapes: number;
    do {
      end = text.indexOf('"', end + 1);
      escapes = 0;
      while (text.codePointAt(end - 1 - escapes) === CHAR_BACKSLASH) {
        escapes++;
      }
    } while (escapes % 2 === 1);
    return end;
  }

  protected validateVersion(document: ISparqlJsonDocument | null): void {
    const version = document?.head?.version;
    if (version !== undefined && !this.options.isValidVersion(version)) {
      throw new Error(`Detected unsupported version: ${version}`);
    }
  }
}

const CHAR_QUOTE = 34;
const CHAR_SQUARE_OPEN = 91;
const CHAR_BACKSLASH = 92;
const CHAR_SQUARE_CLOSE = 93;
const CHAR_CURLY_OPEN = 123;
const CHAR_CURLY_CLOSE = 125;

export type SparqlJsonSolution = Record<string, unknown>;

interface ISparqlJsonDocument {
  head?: { version?: string };
  results?: { bindings?: unknown };
}

export interface ISparqlJsonBindingsIteratorOptions<T> {
  /**
   * Convert a solution in the SPARQL JSON results format.
   */
  map: (solution: SparqlJsonSolution) => T;
  /**
   * If the version that is declared in the response is supported.
   */
  isValidVersion: (version: string) => boolean;
  /**
   * Called when this iterator ends before the whole response was received.
   */
  onAbort: () => void;
}
