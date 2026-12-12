// Styles for the fettle.ie insurance calculator. They live inside the
// element's shadow root, so the WordPress theme can't change them and they
// can't change the page. Fonts are inherited from the page (Apercu on
// fettle.ie), headings use Literata as the site does.
export const CALCULATOR_CSS = `
:host {
  display: block;
  --ink: #1c1e24;
  --text: #3d4155;
  --mute: #5f6675;
  --line: #e5e7eb;
  --field: #cfd4dc;
  --teal: #0d9488;
  --teal-dark: #0f766e;
  --pale: #f0fdfa;
  --cta: #b9530f;
  --cta-dark: #9a440b;
  --cream: #fffdf9;
  color: var(--text);
  font: inherit;
  line-height: 1.5;
}
* { box-sizing: border-box; }
[hidden] { display: none !important; }
.card {
  background: var(--cream);
  border: 1px solid var(--line);
  border-radius: 20px;
  padding: clamp(20px, 4vw, 36px);
  max-width: 860px;
  margin: 0 auto;
  text-align: left;
}
h2 {
  font-family: Literata, Georgia, serif;
  color: var(--ink);
  font-size: clamp(1.45rem, 3vw, 1.9rem);
  line-height: 1.25;
  font-weight: 600;
  margin: 0 0 8px;
}
.lead { margin: 0 0 20px; }
.tabs { display: flex; flex-wrap: wrap; gap: 8px; margin: 0 0 20px; }
.tab {
  appearance: none;
  border: 1px solid var(--field);
  background: #fff;
  color: var(--ink);
  border-radius: 999px;
  padding: 8px 16px;
  font: inherit;
  cursor: pointer;
}
.tab[aria-checked="true"] { background: var(--ink); border-color: var(--ink); color: #fff; }
.grid { display: grid; gap: 18px; grid-template-columns: 1fr; }
@media (min-width: 640px) { .grid { grid-template-columns: 1fr 1fr; } }
label, legend { display: block; font-weight: 600; color: var(--ink); margin: 0 0 6px; padding: 0; }
select, input[type="number"] {
  width: 100%;
  font: inherit;
  color: var(--ink);
  background: #fff;
  border: 1px solid var(--field);
  border-radius: 12px;
  padding: 10px 12px;
  min-height: 46px;
}
.hint { font-size: 0.875rem; color: var(--mute); margin: 6px 0 0; }
fieldset { border: 0; margin: 0; padding: 0; min-width: 0; }
.opts { display: grid; gap: 8px; }
.opt {
  display: flex;
  gap: 10px;
  align-items: flex-start;
  background: #fff;
  border: 1px solid var(--line);
  border-radius: 12px;
  padding: 10px 12px;
  cursor: pointer;
  font-weight: 400;
  margin: 0;
}
.opt.on { border-color: var(--teal); background: var(--pale); }
.opt input { margin: 5px 0 0; accent-color: var(--teal); }
.opt span { color: var(--ink); }
.opt small { display: block; color: var(--mute); font-size: 0.875rem; }
.stepper { display: flex; align-items: center; gap: 8px; }
.stepper button {
  flex: none;
  width: 46px;
  height: 46px;
  border-radius: 12px;
  border: 1px solid var(--field);
  background: #fff;
  color: var(--ink);
  font: inherit;
  font-size: 1.25rem;
  cursor: pointer;
}
.stepper input { max-width: 96px; text-align: center; }
.result {
  margin-top: 24px;
  background: #fff;
  border: 1px solid var(--line);
  border-radius: 16px;
  padding: clamp(16px, 3vw, 24px);
}
.big {
  font-family: Literata, Georgia, serif;
  font-size: clamp(1.5rem, 4vw, 2.1rem);
  line-height: 1.2;
  color: var(--ink);
  font-weight: 600;
  margin: 0;
}
.big strong { color: var(--teal-dark); font-weight: 700; }
.sub { margin: 6px 0 0; }
.cover { margin: 14px 0 0; }
dl.rows {
  display: grid;
  grid-template-columns: 1fr auto;
  gap: 6px 16px;
  margin: 14px 0 0;
  padding: 12px 0;
  border-top: 1px solid var(--line);
  border-bottom: 1px solid var(--line);
}
dl.rows dt, dl.rows dd { margin: 0; }
dl.rows dd { text-align: right; color: var(--ink); font-variant-numeric: tabular-nums; white-space: nowrap; }
dl.rows .tot { font-weight: 700; color: var(--ink); }
.notes { margin: 12px 0 0; padding-left: 20px; font-size: 0.925rem; }
.notes li + li { margin-top: 4px; }
.ctas { display: flex; flex-wrap: wrap; gap: 12px 20px; align-items: center; margin-top: 18px; }
.btn {
  display: inline-block;
  background: var(--cta);
  color: #fff;
  text-decoration: none;
  font-weight: 600;
  border-radius: 999px;
  padding: 12px 22px;
}
.btn:hover { background: var(--cta-dark); }
@media (max-width: 480px) { .btn { display: block; width: 100%; text-align: center; } }
.lnk { color: var(--teal-dark); font-weight: 600; }
.fine { font-size: 0.8125rem; color: var(--mute); margin: 18px 0 0; }
.fine a { color: inherit; }
button:focus-visible, select:focus-visible, input:focus-visible, a:focus-visible {
  outline: 3px solid var(--teal);
  outline-offset: 2px;
}
`;
