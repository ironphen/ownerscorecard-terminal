// One quarter's 500 members, for the table on /osc-500: [name, ticker, link, sector, trailing-year revenue,
// revenue, net income, net income a year before], in millions of dollars, largest first.
import index, { COMPANIES } from "../../lib/osc500Page.mjs";

export function getStaticPaths() {
  return index.quarters.map((quarter, i) => ({ params: { quarter }, props: { i } }));
}
export function GET({ props }) {
  const rows = index.members[props.i].map(([id, size, revenue, net, before]) => {
    const c = COMPANIES[id];
    return [c.name, c.ticker, c.href, c.sector, size, revenue, net, before];
  });
  return new Response(JSON.stringify({ quarter: index.quarters[props.i], rows }), { headers: { "Content-Type": "application/json" } });
}
