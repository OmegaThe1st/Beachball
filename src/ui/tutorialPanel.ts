import { COACH_NAME, LESSONS, Tutorial } from '../gameplay/tutorial';

const CHARS_PER_SECOND = 55; // how fast the coach "talks", in real seconds
const MOUTH_RATE = 16;       // mouth opening and closing while talking, per second
const CENTER_SECONDS = 1.1;  // real seconds the card stays a square in the middle when the tutorial opens...
const TEXT_DELAY_SECONDS = 1.8; // ...and the coach only starts talking once it has flown to the top

const CSS = `
/* A tall card on the left, over the stands beside the court, so the court stays in view. Taller rather than wider. */
.tutorial { --width:min(470px,38vw); position:fixed; top:16px; left:16px; transform:translate(0,0);
  z-index:5; pointer-events:none; box-sizing:border-box; width:var(--width); display:flex; align-items:flex-start; gap:10px;
  color:#f2f2f2; font:600 17px/1.45 system-ui,'Segoe UI',sans-serif;
  transition:top .6s ease-in-out, left .6s ease-in-out, transform .6s ease-in-out, width .6s ease-in-out; }
.tutorial[hidden] { display:none; }
/* When the tutorial opens: a square card pops up in the middle, then flies to the top and stays there. */
.tutorial.centered { --width:min(480px,92vw); top:50%; left:50%; transform:translate(-50%,-50%); align-items:flex-start;
  animation:tutorial-in .45s cubic-bezier(.2,1.4,.4,1); }
@keyframes tutorial-in { from { opacity:0; transform:translate(-50%,-50%) scale(.6); } }
.tutorial-coach { flex:none; width:72px; text-align:center; font-size:11px; font-weight:800; color:#f5c542;
  text-shadow:0 1px 3px rgba(0,0,0,0.6); transition:width .6s ease-in-out; }
.centered .tutorial-coach { width:120px; font-size:13px; }
.tutorial-coach svg { display:block; width:100%; height:auto; filter:drop-shadow(0 4px 8px rgba(0,0,0,0.35)); }
.tutorial-bubble { position:relative; flex:1; min-height:0; padding:14px 18px; border-radius:14px; display:grid;
  gap:9px; align-content:start; background:rgba(20,20,20,0.92); border:1px solid #2c2c2c;
  box-shadow:0 4px 12px rgba(0,0,0,0.25);
  transition:min-height .6s ease-in-out, padding .6s ease-in-out; }
.centered .tutorial-bubble { min-height:250px; padding:18px 20px; gap:10px; font-size:17px; }
.tutorial-bubble::before { content:''; position:absolute; left:-9px; top:28px; border:9px solid transparent;
  border-left:0; border-right-color:rgba(20,20,20,0.92); }
.tutorial-head { font-size:13px; display:flex; align-items:center; gap:10px; }
.tutorial-head > :first-child { opacity:0.7; }
.tutorial-count { padding:1px 9px; border-radius:999px; background:#f5c542; color:#141414; font-weight:800; }
.tutorial-speed { padding:1px 9px; border-radius:999px; background:rgba(127,227,255,0.22); color:#bff1ff; font-weight:800; }
.tutorial-caption { font-weight:800; color:#f5c542; }
.tutorial-message { font-weight:800; color:#ff9b8a; }
.tutorial-message.success { color:#8ef0a8; }
.tutorial-next { font-size:13px; opacity:0.75; text-align:right; }
.tutorial kbd { display:inline-block; min-width:1.4em; padding:0 6px; border-radius:6px; font:inherit; font-weight:800;
  text-align:center; background:#f5c542; color:#141414; box-shadow:0 2px 0 rgba(0,0,0,0.35); }
`;

// An original coach: cap, whistle, team polo. The mouth is animated while the text is typed out.
export const COACH_SVG = `
<svg viewBox="0 0 80 96" aria-hidden="true">
  <path d="M6 96 C8 74 22 67 40 67 C58 67 72 74 74 96 Z" fill="#ff7a45"/>
  <path d="M32 67 L40 78 L48 67 Z" fill="#fff"/>
  <rect x="34" y="55" width="12" height="13" fill="#b97c54"/>
  <circle cx="40" cy="41" r="19" fill="#c98d63"/>
  <circle cx="21" cy="43" r="4" fill="#c98d63"/><circle cx="59" cy="43" r="4" fill="#c98d63"/>
  <path d="M21 37 C21 17 59 17 59 37 Z" fill="#2f7fff"/>
  <ellipse cx="40" cy="37" rx="22" ry="4" fill="#1f5fd0"/>
  <path d="M30 42 L36 41.5 M44 41.5 L50 42" stroke="#4a2c1c" stroke-width="1.8" stroke-linecap="round"/>
  <circle class="eye" cx="33" cy="46" r="2.2" fill="#1a1a1a"/><circle class="eye" cx="47" cy="46" r="2.2" fill="#1a1a1a"/>
  <ellipse class="mouth" cx="40" cy="53.5" rx="5" ry="1.4" fill="#5a1e1e"/>
  <path d="M30 67 Q40 84 50 67" stroke="#f2f2f2" stroke-width="1.2" fill="none"/>
  <rect x="36" y="78" width="9" height="5" rx="2" fill="#d5dbe3"/>
</svg>`;

/** The coach beside a speech bubble: what to do in the lesson, what just happened, and why a try failed. */
export class TutorialPanel {
  private readonly element = document.createElement('div');
  private readonly bubble = document.createElement('div');
  private readonly head = document.createElement('div');
  private readonly mouth: SVGEllipseElement;
  private readonly typer = new Typer();
  private readonly lines = new Map<string, { text: string; element: HTMLElement }>();
  private headShown = '';
  private talkTime = 0;
  private shownFor = 0; // real seconds since the card appeared

  constructor() {
    const style = document.createElement('style');
    style.textContent = CSS;
    document.head.appendChild(style);

    const coach = document.createElement('div');
    coach.className = 'tutorial-coach';
    coach.innerHTML = COACH_SVG;
    coach.append(COACH_NAME);
    this.mouth = coach.querySelector('.mouth') as SVGEllipseElement;
    this.bubble.className = 'tutorial-bubble';
    this.head.className = 'tutorial-head';
    this.element.className = 'tutorial';
    this.element.hidden = true;
    this.element.append(coach, this.bubble);
    document.body.appendChild(this.element);
  }

  /** The coach is still saying something; Space should finish it rather than move on. */
  get isTyping(): boolean {
    return this.typer.isTyping;
  }

  finishTyping(): void {
    this.typer.finish();
  }

  update(tutorial: Tutorial | null, realDeltaSeconds: number): void {
    this.element.hidden = tutorial === null || tutorial.isFinished;
    if (tutorial === null || tutorial.isFinished) {
      this.lines.clear();
      this.typer.finish();
      this.shownFor = 0;
      this.element.classList.add('centered'); // ready for the next opening, without a flight from the top
      return;
    }
    this.shownFor += realDeltaSeconds;
    this.element.classList.toggle('centered', this.shownFor < CENTER_SECONDS);
    this.updateHead(tutorial);

    const { message, isSuccess, caption } = tutorial;
    // [line, its style, its text or null]. Every line has its own name, so no two can replace each other.
    const wanted: [string, string, string | null][] = [
      ['text', 'tutorial-text', tutorial.text],
      ['caption', 'tutorial-caption', caption],
      ['message', `tutorial-message${isSuccess ? ' success' : ''}`, message],
      ['next', 'tutorial-next', nextHint(tutorial)],
    ];
    const changed: HTMLElement[] = [];
    for (const [kind, className, text] of wanted) {
      const line = this.lines.get(kind);
      if (text === null) {
        if (line) this.lines.delete(kind);
        continue;
      }
      if (line?.text === text && line.element.className === className) continue;
      const element = withKeys(text);
      element.className = className;
      this.lines.set(kind, { text, element });
      if (kind !== 'next') changed.push(element);
    }
    if (changed.length > 0 || this.bubble.childElementCount !== this.lines.size + 1) {
      const order = wanted.map(([kind]) => this.lines.get(kind)?.element).filter((each) => each !== undefined);
      this.bubble.replaceChildren(this.head, ...order);
    }
    if (changed.length > 0) this.typer.start(changed);

    if (this.shownFor >= TEXT_DELAY_SECONDS) this.typer.update(realDeltaSeconds);
    // Only while words appear: not while the card is still flying in.
    const isTalking = this.typer.isTyping && this.shownFor >= TEXT_DELAY_SECONDS;
    this.talkTime = isTalking ? this.talkTime + realDeltaSeconds : 0;
    const open = isTalking ? Math.abs(Math.sin(Math.PI * MOUTH_RATE * this.talkTime * 0.5)) : 0;
    this.mouth.setAttribute('ry', (1.4 + 2.8 * open).toFixed(2));
  }

  /** The lesson, how many successes it still needs, and the speed of this try. */
  private updateHead({ lessonIndex, lesson, pages, successes, goal, speed }: Tutorial): void {
    const isPlaying = pages === null;
    const key = [lessonIndex, isPlaying, successes, goal, speed].join();
    if (key === this.headShown) return;
    this.headShown = key;
    const name = document.createElement('span');
    const mainCount = LESSONS.filter((each) => !each.isBonus).length;
    name.textContent = lesson.isBonus ? `Bonus lesson · ${lesson.name}` : `Lesson ${lessonIndex + 1} of ${mainCount} · ${lesson.name}`;
    const parts: (HTMLElement | string)[] = [name];
    if (isPlaying && goal > 1) parts.push(pill('tutorial-count', `${Math.min(successes, goal)} / ${goal}`));
    if (isPlaying && speed < 1) parts.push(pill('tutorial-speed', `Speed ${Math.round(speed * 100)}%`));
    this.head.replaceChildren(...parts);
  }
}

/** Shows text a few letters at a time, as if spoken. Key caps appear whole. */
class Typer {
  private parts: { node: Text; full: string; key: HTMLElement | null }[] = [];
  private shown = 0;
  private total = 0;

  get isTyping(): boolean {
    return this.shown < this.total;
  }

  start(elements: HTMLElement[]): void {
    this.finish(); // whatever was still being said shows whole
    this.parts = [];
    for (const element of elements) {
      const walker = document.createTreeWalker(element, NodeFilter.SHOW_TEXT);
      for (let node = walker.nextNode(); node !== null; node = walker.nextNode()) {
        const text = node as Text;
        const key = text.parentElement?.tagName === 'KBD' ? text.parentElement : null;
        this.parts.push({ node: text, full: text.data, key });
        if (key === null) text.data = '';
      }
    }
    this.total = this.parts.reduce((sum, part) => sum + sizeOf(part), 0);
    this.shown = 0;
    this.show();
  }

  update(realDeltaSeconds: number): void {
    if (!this.isTyping) return;
    this.shown = Math.min(this.shown + CHARS_PER_SECOND * realDeltaSeconds, this.total);
    this.show();
  }

  finish(): void {
    this.shown = this.total;
    this.show();
  }

  private show(): void {
    let left = Math.floor(this.shown);
    for (const part of this.parts) {
      const count = Math.min(left, sizeOf(part));
      left -= count;
      // A key cap counts as one letter and then shows whole.
      if (part.key) part.key.style.visibility = count > 0 ? '' : 'hidden';
      else part.node.data = part.full.slice(0, count);
    }
  }
}

function sizeOf({ full, key }: { full: string; key: HTMLElement | null }): number {
  return key ? 1 : full.length;
}

/** What Space does now, if anything. */
function nextHint({ pages, isReading, isHolding, nextLessonIndex }: Tutorial): string | null {
  if (pages !== null) return '[Space] next';
  if (isReading) return '[Space] ready';
  if (!isHolding) return null;
  return nextLessonIndex >= 0 ? '[Space] next lesson' : '[Space] finish';
}

function pill(className: string, text: string): HTMLElement {
  const element = document.createElement('span');
  element.className = className;
  element.textContent = text;
  return element;
}

/** Text in which `[J]` becomes a key cap. */
function withKeys(text: string): HTMLElement {
  const element = document.createElement('div');
  for (const [index, part] of text.split(/\[([^\]]+)\]/).entries()) {
    if (index % 2 === 0) {
      element.append(part);
    } else {
      const cap = document.createElement('kbd');
      cap.textContent = part;
      element.append(cap);
    }
  }
  return element;
}
