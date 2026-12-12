// Styles for the fettle.ie insurance calculator. They live inside the
// element's shadow root, so the WordPress theme can't change them and they
// can't change the page. Fonts are inherited from the page (Apercu on
// fettle.ie), headings use Literata as the site does. One column on phones;
// when the calculator itself is 720px wide or more, the answer sits beside
// the choices.
export const CALCULATOR_CSS = `
:host {
  display: block;
  container-type: inline-size;
  --ink: #1c1e24;
  --text: #3d4155;
  --mute: #5f6675;
  --line: #e5e7eb;
  --field: #cfd4dc;
  --teal: #0d9488;
  --teal-dark: #0f766e;
  --pale: #f0fdfa;
  --track: #efece5;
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
  padding: clamp(20px, 4vw, 32px);
  max-width: 860px;
  margin: 0 auto;
  text-align: left;
}
h2 {
  font-family: Literata, Georgia, serif;
  color: var(--ink);
  font-size: clamp(1.45rem, 3vw, 1.75rem);
  line-height: 1.2;
  font-weight: 600;
  margin: 0 0 18px;
}
.layout, .inputs { display: grid; gap: 18px; align-content: start; }
@container (min-width: 720px) {
  .layout { grid-template-columns: minmax(0, 1fr) minmax(0, 1.15fr); gap: 28px; align-items: start; }
}
fieldset { border: 0; margin: 0; padding: 0; min-width: 0; }
legend, label[for] { display: block; font-weight: 600; color: var(--ink); margin: 0 0 8px; padding: 0; }
.sr, .sr-text { position: absolute; width: 1px; height: 1px; margin: 0; padding: 0; overflow: hidden; clip: rect(0 0 0 0); white-space: nowrap; border: 0; }
.sr { opacity: 0; }
.seg { display: grid; grid-template-columns: repeat(3, minmax(0, 1fr)); gap: 4px; background: var(--track); border-radius: 12px; padding: 4px; }
.seg-opt {
  position: relative;
  display: flex;
  align-items: center;
  justify-content: center;
  text-align: center;
  min-height: 44px;
  padding: 6px 4px;
  border-radius: 9px;
  font-size: 0.875rem;
  font-weight: 600;
  line-height: 1.2;
  color: var(--ink);
  cursor: pointer;
}
.seg-opt.on { background: #fff; box-shadow: 0 1px 3px rgba(28, 30, 36, 0.15); }
.tiles { display: grid; grid-template-columns: repeat(2, minmax(0, 1fr)); gap: 8px; }
.tile {
  position: relative;
  display: flex;
  align-items: center;
  min-height: 52px;
  padding: 10px 14px;
  border: 1.5px solid var(--field);
  border-radius: 12px;
  background: #fff;
  color: var(--ink);
  font-weight: 600;
  cursor: pointer;
}
.tile.on { border-color: var(--teal); background: var(--pale); }
select {
  width: 100%;
  font: inherit;
  color: var(--ink);
  background: #fff;
  border: 1px solid var(--field);
  border-radius: 12px;
  padding: 10px 12px;
  min-height: 48px;
}
.hint { font-size: 0.875rem; color: var(--mute); margin: 6px 0 0; }
.result {
  background: #fff;
  border: 1px solid var(--line);
  border-radius: 16px;
  padding: clamp(16px, 3vw, 22px);
  display: grid;
  gap: 16px;
}
.eyebrow { margin: 0; color: var(--mute); font-size: 0.875rem; }
.net {
  margin: 2px 0 0;
  font-family: Literata, Georgia, serif;
  color: var(--teal-dark);
  font-weight: 700;
  font-size: 3rem;
  line-height: 1.1;
  font-variant-numeric: tabular-nums;
}
.after { margin: 2px 0 0; color: var(--ink); font-weight: 600; }
.bar { display: flex; height: 14px; margin-top: 14px; border-radius: 999px; overflow: hidden; background: var(--track); }
.bar span { background: var(--teal); }
.split { display: flex; justify-content: space-between; gap: 12px; margin: 6px 0 0; font-size: 0.875rem; font-weight: 600; color: var(--ink); }
.split .pays { color: var(--teal-dark); }
.total { margin: 14px 0 0; }
.total strong { color: var(--ink); }
.callout { margin: 12px 0 0; padding: 10px 12px; border-radius: 10px; background: #fff4e8; color: var(--ink); font-size: 0.875rem; }
.big { font-family: Literata, Georgia, serif; font-size: 1.5rem; line-height: 1.2; color: var(--ink); font-weight: 600; margin: 0; }
.sub { margin: 8px 0 0; }
#status > .sub:first-child { margin: 0; }
#estimate { display: grid; gap: 14px; }
#priceBox legend { font-size: 0.875rem; }
.opts { border: 1px solid var(--line); border-radius: 12px; overflow: hidden; }
.opt {
  display: flex;
  align-items: center;
  gap: 10px;
  min-height: 48px;
  padding: 0 12px;
  border-top: 1px solid var(--line);
  color: var(--ink);
  font-size: 0.875rem;
  cursor: pointer;
}
.opt:first-child { border-top: 0; }
.opt.on { background: var(--pale); }
.opt input { flex: none; width: 18px; height: 18px; margin: 0; accent-color: var(--teal); }
.opt .name { flex: 1; font-weight: 600; }
.opt .price { white-space: nowrap; font-variant-numeric: tabular-nums; }
.opt .price span { color: var(--mute); font-size: 0.8125rem; }
.more {
  display: flex;
  justify-content: space-between;
  align-items: center;
  width: 100%;
  min-height: 44px;
  padding: 12px 0 0;
  border: 0;
  border-top: 1px solid var(--line);
  background: none;
  color: var(--teal-dark);
  font: inherit;
  font-weight: 600;
  text-align: left;
  cursor: pointer;
}
#workings { display: grid; gap: 12px; font-size: 0.875rem; }
#workings p { margin: 0; }
dl.rows { display: grid; grid-template-columns: 1fr auto; gap: 6px 16px; margin: 0; }
dl.rows dt, dl.rows dd { margin: 0; }
dl.rows dd { text-align: right; color: var(--ink); font-variant-numeric: tabular-nums; white-space: nowrap; }
dl.rows .tot { font-weight: 700; color: var(--ink); }
.nrow { display: flex; align-items: center; justify-content: space-between; gap: 8px; }
.nrow label { font-weight: 400; color: var(--text); margin: 0; }
.stepper { display: flex; align-items: center; gap: 6px; }
.stepper button {
  flex: none;
  width: 44px;
  height: 44px;
  border-radius: 10px;
  border: 1px solid var(--field);
  background: #fff;
  color: var(--ink);
  font: inherit;
  font-size: 1.125rem;
  cursor: pointer;
}
.stepper input {
  width: 56px;
  min-height: 44px;
  font: inherit;
  font-weight: 700;
  color: var(--ink);
  text-align: center;
  border: 1px solid var(--field);
  border-radius: 10px;
}
.notes { margin: 0; padding-left: 18px; }
.notes li + li { margin-top: 4px; }
.ctas { display: grid; gap: 12px; text-align: center; }
.btn {
  display: block;
  background: var(--cta);
  color: #fff;
  text-decoration: none;
  font-weight: 600;
  border-radius: 999px;
  padding: 13px 22px;
}
.btn:hover { background: var(--cta-dark); }
.lnk { color: var(--teal-dark); font-weight: 600; }
/* layout="compact": the short card on an insurer's own page. */
.compact { display: grid; gap: 14px; max-width: 640px; background: var(--pale); border-color: #99d5cd; border-radius: 18px; }
.compact h2 { font-size: 1.375rem; line-height: 1.25; margin: 0; }
.lede { margin: 4px 0 0; }
.chips { display: flex; flex-wrap: wrap; gap: 6px; }
.chip {
  position: relative;
  display: inline-flex;
  align-items: center;
  min-height: 44px;
  padding: 6px 14px;
  border: 1.5px solid #99d5cd;
  border-radius: 999px;
  background: #fff;
  color: var(--ink);
  font-size: 0.875rem;
  font-weight: 600;
  cursor: pointer;
}
.chip.on { background: var(--teal-dark); border-color: var(--teal-dark); color: #fff; }
.compact label[for] { font-size: 0.875rem; margin-bottom: 6px; }
.answer { background: #fff; border-radius: 14px; padding: 14px 16px; display: grid; gap: 4px; }
.headline { margin: 0; display: flex; align-items: baseline; flex-wrap: wrap; gap: 2px 8px; }
.compact .net { margin: 0; font-size: 2.375rem; }
.per { font-weight: 600; color: var(--ink); }
.pays { margin: 6px 0 0; font-size: 0.875rem; }
.compact .callout { margin-top: 10px; }
.toggle {
  justify-self: start;
  min-height: 44px;
  padding: 0;
  border: 0;
  background: none;
  color: var(--teal-dark);
  font: inherit;
  font-weight: 600;
  text-decoration: underline;
  cursor: pointer;
}
.compact #estimate { gap: 0; }
.compact #workings { border-top: 1px solid var(--line); padding-top: 10px; }
.msg-title { margin: 0; font-size: 1.0625rem; font-weight: 700; color: var(--ink); }
.msg { margin: 4px 0 0; font-size: 0.875rem; }
.compact .fine { margin: 0; }
@container (max-width: 400px) {
  .card { padding: 18px 14px; }
  .result { padding: 14px 12px; }
  .tile { padding: 10px 12px; font-size: 0.9375rem; }
  .opt { padding: 0 10px; gap: 8px; }
  .btn { padding: 13px 16px; font-size: 0.9375rem; }
  .chip { padding: 6px 12px; }
}
.small { margin: 0; font-size: 0.8125rem; }
.small a { color: var(--mute); }
.fine { font-size: 0.8125rem; color: var(--mute); margin: 18px 0 0; }
.fine a { color: inherit; }
button:focus-visible, select:focus-visible, input:focus-visible, a:focus-visible,
.seg-opt:has(input:focus-visible), .tile:has(input:focus-visible), .chip:has(input:focus-visible) {
  outline: 3px solid var(--teal);
  outline-offset: 2px;
}
`;
