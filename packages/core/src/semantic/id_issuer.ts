import type { Deck } from "../schema/deck.ts";

const ID_NUMBER = /^[se]([1-9][0-9]*)$/;

function largestNumber(ids: Iterable<string>): number {
  let max = 0;
  for (const id of ids) {
    const match = ID_NUMBER.exec(id);
    if (match !== null) max = Math.max(max, Number(match[1]));
  }
  return max;
}

/**
 * Id allocation of one batch (01 "Идентификаторы", R4): the next number is 1 + the
 * largest number in the deck before the batch or issued in the batch, per prefix.
 */
export class IdIssuer {
  private lastSlide: number;
  private lastElement: number;
  /** Ids issued in this batch; operations may not refer to them. */
  private readonly issued = new Set<string>();

  constructor(deck: Deck) {
    this.lastSlide = largestNumber(deck.slides.map((s) => s.id));
    this.lastElement = largestNumber(deck.slides.flatMap((s) => s.elements.map((e) => e.id)));
  }

  slide(): string {
    this.lastSlide += 1;
    return this.issue(`s${this.lastSlide}`);
  }

  element(): string {
    this.lastElement += 1;
    return this.issue(`e${this.lastElement}`);
  }

  /** True for an id issued in this batch: not addressable by operations. */
  isIssued(id: string): boolean {
    return this.issued.has(id);
  }

  private issue(id: string): string {
    this.issued.add(id);
    return id;
  }
}
