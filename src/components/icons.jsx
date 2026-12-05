import React from 'react';

// Minimal stroke icon set (24×24 grid, currentColor).
const P = { fill: 'none', stroke: 'currentColor', strokeWidth: 1.9, strokeLinecap: 'round', strokeLinejoin: 'round' };

export function Icon({ name, size = 17, ...rest }) {
  const paths = ICONS[name] || ICONS.circle;
  return (
    <svg width={size} height={size} viewBox="0 0 24 24" aria-hidden="true" {...rest}>
      {paths}
    </svg>
  );
}

const ICONS = {
  dashboard: <><rect x="3" y="3" width="7.5" height="8.5" rx="1.6" {...P} /><rect x="13.5" y="3" width="7.5" height="5" rx="1.6" {...P} /><rect x="13.5" y="10.5" width="7.5" height="10.5" rx="1.6" {...P} /><rect x="3" y="14" width="7.5" height="7" rx="1.6" {...P} /></>,
  folder: <><path d="M3 7a2 2 0 0 1 2-2h4l2 2.5h8a2 2 0 0 1 2 2V17a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2z" {...P} /></>,
  building: <><rect x="5" y="3" width="14" height="18" rx="1.5" {...P} /><path d="M9 7h2M13 7h2M9 11h2M13 11h2M9 15h2M13 15h2M10.5 21v-3h3v3" {...P} /></>,
  calendar: <><rect x="3.5" y="5" width="17" height="16" rx="2" {...P} /><path d="M3.5 10h17M8 3v4M16 3v4M8 14.5l2.5 2.5 5-5" {...P} /></>,
  users: <><circle cx="9" cy="8" r="3.4" {...P} /><path d="M3.5 20c.6-3.4 2.9-5.2 5.5-5.2s4.9 1.8 5.5 5.2" {...P} /><path d="M16 5.6a3.4 3.4 0 0 1 0 5.6M17.5 14.9c2 .7 3.4 2.4 3.9 5.1" {...P} /></>,
  box: <><path d="M12 3l8 4.2v9.6L12 21l-8-4.2V7.2z" {...P} /><path d="M4.3 7.4L12 11.5l7.7-4.1M12 11.5V21" {...P} /></>,
  money: <><rect x="3" y="6" width="18" height="13" rx="2" {...P} /><circle cx="12" cy="12.5" r="2.6" {...P} /><path d="M7 9.5h.01M17 15.5h.01" {...P} /></>,
  shield: <><path d="M12 3l7.5 3v5.2c0 4.7-3.2 8-7.5 9.8-4.3-1.8-7.5-5.1-7.5-9.8V6z" {...P} /><path d="M9 12l2.2 2.2L15.5 10" {...P} /></>,
  report: <><path d="M6 3h9l4 4v14H6z" {...P} /><path d="M14.5 3v4.5H19M9 12h6M9 15.5h6M9 8.5h2" {...P} /></>,
  spark: <><path d="M12 3l1.7 5.1L19 10l-5.3 1.9L12 17l-1.7-5.1L5 10l5.3-1.9z" {...P} /><path d="M18.5 15.5l.8 2.2 2.2.8-2.2.8-.8 2.2-.8-2.2-2.2-.8 2.2-.8z" {...P} /></>,
  gear: <><circle cx="12" cy="12" r="3.2" {...P} /><path d="M12 2.8l1.2 2.6 2.8-.6 1 2.7 2.7 1-.6 2.8 2.6 1.2-2.6 1.2.6 2.8-2.7 1-1 2.7-2.8-.6L12 21.2l-1.2-2.6-2.8.6-1-2.7-2.7-1 .6-2.8L2.3 12l2.6-1.2-.6-2.8 2.7-1 1-2.7 2.8.6z" {...P} /></>,
  bell: <><path d="M6 9.5a6 6 0 0 1 12 0c0 4.3 1.5 5.7 1.5 5.7H4.5S6 13.8 6 9.5z" {...P} /><path d="M10 19a2.2 2.2 0 0 0 4 0" {...P} /></>,
  menu: <><path d="M4 6.5h16M4 12h16M4 17.5h16" {...P} /></>,
  plus: <><path d="M12 5v14M5 12h14" {...P} /></>,
  edit: <><path d="M4 20h4L19.5 8.5a2.1 2.1 0 0 0-3-3L5 17z" {...P} /><path d="M14.5 6.5l3 3" {...P} /></>,
  trash: <><path d="M4 7h16M9.5 7V5a1.5 1.5 0 0 1 1.5-1.5h2A1.5 1.5 0 0 1 14.5 5v2M6.5 7l1 13h9l1-13M10 11v5M14 11v5" {...P} /></>,
  upload: <><path d="M12 16V4.8M7.5 9L12 4.5 16.5 9M4.5 15.5v3A2 2 0 0 0 6.5 20.5h11a2 2 0 0 0 2-2v-3" {...P} /></>,
  download: <><path d="M12 4v11.2M7.5 10.7L12 15.2l4.5-4.5M4.5 15.5v3A2 2 0 0 0 6.5 20.5h11a2 2 0 0 0 2-2v-3" {...P} /></>,
  search: <><circle cx="11" cy="11" r="6.5" {...P} /><path d="M16 16l4.5 4.5" {...P} /></>,
  check: <><path d="M5 12.5l4.5 4.5L19 7.5" {...P} /></>,
  alert: <><path d="M12 4L2.8 20h18.4z" {...P} /><path d="M12 10v4.5M12 17.3h.01" {...P} /></>,
  clock: <><circle cx="12" cy="12" r="8.5" {...P} /><path d="M12 7.5V12l3 2" {...P} /></>,
  camera: <><path d="M4 8.5A2 2 0 0 1 6 6.5h1.5L9 4.5h6l1.5 2H18a2 2 0 0 1 2 2v9a2 2 0 0 1-2 2H6a2 2 0 0 1-2-2z" {...P} /><circle cx="12" cy="13" r="3.4" {...P} /></>,
  logout: <><path d="M14 4.5H6.5A2 2 0 0 0 4.5 6.5v11a2 2 0 0 0 2 2H14M10.5 12h9.5M17 8.5l3.5 3.5L17 15.5" {...P} /></>,
  eye: <><path d="M2.5 12S6 5.5 12 5.5 21.5 12 21.5 12 18 18.5 12 18.5 2.5 12 2.5 12z" {...P} /><circle cx="12" cy="12" r="3" {...P} /></>,
  send: <><path d="M21 3.5L10.5 14M21 3.5l-6.8 17-3.7-6.5L4 10.3z" {...P} /></>,
  hardhat: <><path d="M4.5 15.5a7.5 7.5 0 0 1 15 0z" {...P} /><path d="M9.5 8.7V5.5a1 1 0 0 1 1-1h3a1 1 0 0 1 1 1v3.2M3 15.5h18M8 19h8" {...P} /></>,
  trend: <><path d="M4 17l5-5.5 3.5 3L20 7" {...P} /><path d="M15 7h5v5" {...P} /></>,
  wrench: <><path d="M14.7 6.3a4.5 4.5 0 0 0-6 5.6L4 16.6V20h3.4l4.7-4.7a4.5 4.5 0 0 0 5.6-6L15.5 12 12 8.5z" {...P} /></>,
  doc: <><path d="M6 3h9l4 4v14H6z" {...P} /><path d="M14.5 3v4.5H19" {...P} /></>,
  home: <><path d="M4 11l8-7 8 7v9a1.5 1.5 0 0 1-1.5 1.5h-13A1.5 1.5 0 0 1 4 20z" {...P} /><path d="M9.5 20.5v-6h5v6" {...P} /></>,
  filter: <><path d="M4 6h16l-6 7v5.5l-4 2V13z" {...P} /></>,
  refresh: <><path d="M20 12a8 8 0 1 1-2.3-5.6M20 4v4.5h-4.5" {...P} /></>,
  chat: <><path d="M20.5 12c0 4.1-3.8 7.5-8.5 7.5-1.3 0-2.6-.3-3.7-.7L4 20.5l1.7-4A7.2 7.2 0 0 1 3.5 12C3.5 7.9 7.3 4.5 12 4.5s8.5 3.4 8.5 7.5z" {...P} /></>,
  cube: <><path d="M12 2.8l8 4v10.4l-8 4-8-4V6.8z" {...P} /><path d="M4.3 7L12 11 19.7 7M12 11v10" {...P} /></>,
  grid: <><rect x="3.5" y="3.5" width="7" height="7" rx="1.4" {...P} /><rect x="13.5" y="3.5" width="7" height="7" rx="1.4" {...P} /><rect x="3.5" y="13.5" width="7" height="7" rx="1.4" {...P} /><rect x="13.5" y="13.5" width="7" height="7" rx="1.4" {...P} /></>,
  layers: <><path d="M12 3.5l8.5 4.5L12 12.5 3.5 8z" {...P} /><path d="M3.5 12.5L12 17l8.5-4.5M3.5 16.5L12 21l8.5-4.5" {...P} /></>,
  print: <><path d="M7 8V4h10v4M7 17H5a2 2 0 0 1-2-2v-4a2 2 0 0 1 2-2h14a2 2 0 0 1 2 2v4a2 2 0 0 1-2 2h-2" {...P} /><rect x="7" y="14" width="10" height="6.5" rx="1" {...P} /></>,
  save: <><path d="M5 3.5h11L20.5 8v12.5h-15z" {...P} /><path d="M8 3.5V9h7V3.5M8 20.5V14h8v6.5" {...P} /></>,
  lock: <><rect x="5" y="10.5" width="14" height="10" rx="2" {...P} /><path d="M8.5 10.5V8a3.5 3.5 0 0 1 7 0v2.5" {...P} /></>,
  user: <><circle cx="12" cy="8" r="3.8" {...P} /><path d="M4.5 20.5c.8-4 3.9-6 7.5-6s6.7 2 7.5 6" {...P} /></>,
  ban: <><circle cx="12" cy="12" r="8.5" {...P} /><path d="M6 6l12 12" {...P} /></>,
  circle: <><circle cx="12" cy="12" r="8" {...P} /></>,
  history: <><path d="M3.5 12a8.5 8.5 0 1 0 2.6-6.1M3.5 4.5V9H8" {...P} /><path d="M12 7.5V12l3.2 2" {...P} /></>,
  settings: <><circle cx="12" cy="12" r="3.2" {...P} /><path d="M12 2.8l1.2 2.6 2.8-.6 1 2.7 2.7 1-.6 2.8 2.6 1.2-2.6 1.2.6 2.8-2.7 1-1 2.7-2.8-.6L12 21.2l-1.2-2.6-2.8.6-1-2.7-2.7-1 .6-2.8L2.3 12l2.6-1.2-.6-2.8 2.7 1 1-2.7 2.8.6z" {...P} /></>,
};
