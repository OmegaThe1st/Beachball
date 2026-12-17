const FADE_IN_MS = 250;
const FADE_OUT_MS = 450;
const TIP_SECONDS = 3.2;

/** Short tips, one shown at a time; a new one on every loading screen. */
const TIPS: readonly string[] = [
  'Serve with a perfectly timed hit and the ball floats: it swerves on its way over.',
  'Hold A or D as you hit a spike to send it toward that sideline. Hit around the blocker.',
  'Press K in the air instead of J to tip the ball softly over the block.',
  'Hold J at the net to load a block, and let go when the crouch is deepest.',
  'As setter, J changes where the set goes and K how fast. Watch where the blocker stands.',
  'Too far to reach? Run and press L to dive. The faster you run, the further you go.',
  'Watch the defenders: a spike placed far from them is hard to dig.',
  'On the third touch with no attack ready, Space sends a free ball over the net.',
  'Start your approach when the spot on the sand turns green.',
];

export interface LoadingInfo {
  /** What is being started, such as "vs CPU" or "Tutorial · Quick start". */
  mode: string;
  /** A line under it, such as "Setter · Medium opponents". */
  detail: string;
}

const CSS = `
.loading-screen { position:fixed; inset:0; z-index:15; display:grid; place-items:center; background:#141414; color:#f2f2f2;
  font:600 15px/1.35 system-ui,'Segoe UI',sans-serif; opacity:0; pointer-events:none; }
.loading-screen.is-shown { pointer-events:auto; }
.loading-box { width:min(460px,88vw); display:grid; gap:22px; }
.loading-brand { display:flex; align-items:center; gap:10px; font-size:20px; font-weight:800; color:#f5c542; }
.loading-brand i { width:24px; height:24px; border-radius:50%; border:2.5px solid #f5c542; box-sizing:border-box;
  animation:loading-spin 1.1s linear infinite;
  background:radial-gradient(circle at 30% 30%, transparent 45%, #f5c542 47% 55%, transparent 57%); }
.loading-mode { margin:0; font-size:44px; font-weight:900; line-height:1; letter-spacing:-0.03em; }
.loading-detail { margin:8px 0 0; color:#9a9a9a; font-weight:600; }
.loading-bar { height:4px; border-radius:2px; background:#2c2c2c; overflow:hidden; }
.loading-bar span { display:block; width:35%; height:100%; border-radius:2px; background:#f5c542;
  animation:loading-slide 1.1s cubic-bezier(.45,0,.55,1) infinite; }
.loading-tip { padding:14px 16px; border:1px solid #2c2c2c; border-radius:12px; background:#1a1a1a; font-weight:500; color:#d6d6d6; }
.loading-tip b { display:block; margin-bottom:4px; font-size:11px; letter-spacing:0.12em; color:#f5c542; }
@keyframes loading-spin { to { transform:rotate(360deg); } }
@keyframes loading-slide { from { transform:translateX(-100%); } to { transform:translateX(290%); } }
`;

/**
 * The screen between the start screen and the game: the title, what is being started, a moving bar and a tip.
 * It stays up exactly as long as the game needs; it never waits longer on purpose.
 */
export class LoadingScreen {
  private readonly element = document.createElement('div');
  private readonly mode = document.createElement('h2');
  private readonly detail = document.createElement('p');
  private readonly tip = document.createElement('span');
  private tipIndex = Math.floor(Math.random() * TIPS.length);
  private tipTimer: number | undefined;

  constructor() {
    const style = document.createElement('style');
    style.textContent = CSS;
    document.head.append(style);
    this.element.className = 'loading-screen';
    this.element.hidden = true;
    const box = document.createElement('div');
    box.className = 'loading-box';
    const brand = document.createElement('div');
    brand.className = 'loading-brand';
    brand.append(document.createElement('i'), 'beachball');
    this.mode.className = 'loading-mode';
    this.detail.className = 'loading-detail';
    const heading = document.createElement('div');
    heading.append(this.mode, this.detail);
    const bar = document.createElement('div');
    bar.className = 'loading-bar';
    bar.append(document.createElement('span'));
    const tipBox = document.createElement('div');
    tipBox.className = 'loading-tip';
    const tipLabel = document.createElement('b');
    tipLabel.textContent = 'TIP';
    tipBox.append(tipLabel, this.tip);
    box.append(brand, heading, bar, tipBox);
    this.element.append(box);
    document.body.append(this.element);
  }

  /** Fades in over the game; resolves once it covers the screen. */
  show({ mode, detail }: LoadingInfo): Promise<void> {
    this.mode.textContent = mode;
    this.detail.textContent = detail;
    this.tipIndex = (this.tipIndex + 1) % TIPS.length;
    this.tip.textContent = TIPS[this.tipIndex];
    window.clearInterval(this.tipTimer);
    this.tipTimer = window.setInterval(() => {
      this.tipIndex = (this.tipIndex + 1) % TIPS.length;
      this.tip.textContent = TIPS[this.tipIndex];
    }, TIP_SECONDS * 1000);
    this.element.hidden = false;
    this.element.classList.add('is-shown');
    const fade = this.element.animate([{ opacity: 0 }, { opacity: 1 }], { duration: FADE_IN_MS, fill: 'forwards' });
    return fade.finished.then(() => undefined);
  }

  /** Fades out, showing the game below. */
  hide(): void {
    window.clearInterval(this.tipTimer);
    this.element.classList.remove('is-shown');
    const fade = this.element.animate([{ opacity: 1 }, { opacity: 0 }], { duration: FADE_OUT_MS, fill: 'forwards' });
    void fade.finished.then(() => {
      if (!this.element.classList.contains('is-shown')) this.element.hidden = true;
    });
  }
}
