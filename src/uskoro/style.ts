// Raspored „Uskoro!”: samo centriranje znaka i naslova. Boje, font i pozadina dolaze iz tokena `src/style.css`
// (`--ground`, `--sheet`, `--ff-display`); `inlineStyle` ga ugrađuje ispred ovih pravila.
export const USKORO_CSS = `
.uskoro { display: flex; flex-direction: column; align-items: center; gap: 28px; text-align: center; }
.uskoro .mark { display: block; width: 120px; height: 120px; }
.uskoro h1 { margin: 0; color: var(--sheet); font: 400 42px/1.08 var(--ff-display); letter-spacing: -0.025em; }
`;
