// The company page's sections, in order: the jump bar and the site search both read this list, and
// CompanySections.astro renders it. A section with nothing to show for a company drops out of all three.
export const COMPANY_SECTIONS = [
  ["act-what", "The business", "Business"],
  ["act-moved", "What changed", "Changes"],
  ["act-record", "The record", "Record"],
  ["act-returns", "Returns", "Returns"],
  ["act-strength", "Financial strength", "Strength"],
  ["act-capital", "Capital allocation", "Capital"],
  ["act-management", "Management", "Management"],
  ["act-price", "The price", "Price"],
];
export const SECTION_LINKS = COMPANY_SECTIONS.map(([id, , label]) => ({ href: `#${id}`, label }));
export const SECTION_TITLE = Object.fromEntries(COMPANY_SECTIONS.map(([id, title]) => [id, title]));
