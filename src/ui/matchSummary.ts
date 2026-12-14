import { MatchStats, PlayerStats } from '../gameplay/matchStats';
import { PlayerState } from '../gameplay/playerState';
import { TEAMS } from './scoreboard';

const ROWS: [keyof PlayerStats, string][] = [
  ['kills', 'Kills'],
  ['aces', 'Aces'],
  ['blocks', 'Blocks'],
  ['digs', 'Digs'],
  ['errors', 'Errors'],
];

/** The table on the result screen: the human's own numbers, then both teams' totals. */
export function createMatchSummary(stats: MatchStats, human: PlayerState, blue: PlayerState[], red: PlayerState[]): HTMLElement {
  const columns = [
    { name: 'You', color: '#ffe066', total: stats.totalOf(human) },
    { ...TEAMS.human, total: stats.totalOf(...blue) },
    { ...TEAMS.ai, total: stats.totalOf(...red) },
  ];

  const table = document.createElement('table');
  table.style.cssText = 'width:100%;table-layout:fixed;border-collapse:collapse;font-variant-numeric:tabular-nums;';
  const head = table.createTHead().insertRow();
  head.append(cell('td', ''));
  for (const { name, color } of columns) {
    const heading = cell('th', name);
    heading.style.borderBottom = `3px solid ${color}`;
    head.append(heading);
  }
  const body = table.createTBody();
  for (const [key, label] of ROWS) {
    const row = body.insertRow();
    const heading = cell('th', label);
    heading.style.textAlign = 'left';
    row.append(heading, ...columns.map(({ total }) => cell('td', String(total[key]))));
  }

  const rally = document.createElement('div');
  rally.textContent = `Longest rally: ${stats.longestRally} touches`;
  rally.style.cssText = 'margin:10px 0 6px;text-align:center;opacity:0.8;';
  const summary = document.createElement('div');
  summary.append(table, rally);
  return summary;
}

function cell(tag: 'td' | 'th', text: string): HTMLElement {
  const element = document.createElement(tag);
  element.textContent = text;
  element.style.cssText = 'padding:6px 4px;text-align:center;';
  return element;
}
