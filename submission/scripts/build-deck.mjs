import fs from 'node:fs/promises';
import path from 'node:path';
import { createRequire } from 'node:module';
import { fileURLToPath, pathToFileURL } from 'node:url';

const output = fileURLToPath(new URL('../', import.meta.url));
const work = path.join(output, '.work', 'deck');
const docs = path.resolve(output, '../docs');
const require = createRequire(import.meta.url);
const toolPath = require.resolve('@oai/artifact-tool', {
  paths: process.env.ARTIFACT_MODULES ? [process.env.ARTIFACT_MODULES] : [output],
});
const { Presentation, PresentationFile } = await import(pathToFileURL(toolPath).href);

const W = 1280;
const H = 720;
const c = {
  paper: '#F4F1E8', ink: '#182A23', forest: '#17372B', soft: '#40554A',
  line: '#C8CCC0', pale: '#DDE5D7', leaf: '#BDD2A0', clay: '#9C442D',
  light: '#E0EAD9', darkLine: '#4E705D', white: '#FFFEF9',
};
const type = { serif: 'Georgia', sans: 'Arial' };
const src = {
  repo: 'https://github.com/lucky07-07/nammavoice-civic-voice-platform',
  live: 'https://nammavoice-bengaluru.vercel.app',
  census: 'https://www.niti.gov.in/node/2278',
  city: 'https://censusindia.gov.in/nada/index.php/catalog/584/download/1984/DH_2011_2918_PART_A_DCHB_BANGALORE.pdf',
  bodhan: 'https://console.bodhan.ai/#pricing',
  openrouter: 'https://openrouter.ai/google/gemma-4-31b-it',
  vercel: 'https://vercel.com/docs/vercel-blob/usage-and-pricing',
};
const deck = Presentation.create({ slideSize: { width: W, height: H } });

function shape(slide, name, geometry, x, y, w, h, fill, stroke = 'none', sw = 0) {
  return slide.shapes.add({
    name, geometry, position: { left: x, top: y, width: w, height: h },
    fill, line: { fill: stroke, width: sw, style: 'solid' },
  });
}
function box(slide, name, x, y, w, h, fill) {
  return shape(slide, name, 'rect', x, y, w, h, fill);
}
function line(slide, name, x, y, w, color = c.line) {
  box(slide, name, x, y, w, 1, color);
}
function text(slide, value, x, y, w, h, opts = {}) {
  const { size = 22, color = c.ink, family = type.sans, bold = false, italic = false, link } = opts;
  const t = shape(slide, value.replaceAll('\n', ' ').slice(0, 95), 'textbox', x, y, w, h, 'none');
  t.text = value;
  t.text.style = {
    typeface: family, fontSize: size, color, bold, italic, autoFit: 'none', wrap: 'none',
    verticalAlignment: 'top', insets: { left: 0, right: 0, top: 0, bottom: 0 },
  };
  if (link) t.text.get(value).link = { uri: link, isExternal: true, colorSource: 'text' };
  return t;
}
function lines(slide, value, x, y, w, opts = {}) {
  const leading = opts.leading ?? Math.round((opts.size ?? 22) * 1.34);
  value.split('\n').forEach((lineText, index) =>
    text(slide, lineText, x, y + leading * index, w, leading + 3, opts));
}
function label(slide, value, x, y, w = 400, color = c.clay) {
  text(slide, value, x, y, w, 22, { size: 14, bold: true, color });
}
function headline(slide, value, x = 72, y = 95, w = 1136, opts = {}) {
  lines(slide, value, x, y, w, { family: type.serif, size: 51, leading: 60, ...opts });
}
function body(slide, value, x, y, w, opts = {}) {
  lines(slide, value, x, y, w, { size: 21, leading: 30, color: c.soft, ...opts });
}
function note(slide, value, x, y, w, link) {
  text(slide, value, x, y, w, 23, { size: 14, color: c.soft, link });
}
function base(section, dark = false) {
  const s = deck.slides.add();
  const n = deck.slides.items.length;
  s.background.fill = dark ? c.forest : c.paper;
  const subtle = dark ? c.leaf : c.soft;
  const rule = dark ? c.darkLine : c.line;
  label(s, 'NAMMAVOICE', 72, 37, 220, subtle);
  label(s, section.toUpperCase(), 880, 37, 300, subtle);
  line(s, 'Header rule', 72, 65, 1136, rule);
  line(s, 'Footer rule', 72, 655, 1136, rule);
  text(s, String(n).padStart(2, '0') + ' / 10', 1132, 668, 77, 24, { size: 13, color: subtle });
  return s;
}
function notes(slide, value) {
  slide.speakerNotes.textFrame.setText(value);
}
function circle(slide, name, x, y, d, fill, stroke = 'none', sw = 0) {
  shape(slide, name, 'ellipse', x, y, d, d, fill, stroke, sw);
}
function wave(slide, x, y, steps, color) {
  steps.forEach((height, i) => box(slide, 'Waveform', x + i * 10, y - height / 2, 3, height, color));
}
async function screen(slide, file, x, y, width) {
  const height = width * 720 / 1280;
  box(slide, 'Screenshot shadow', x + 7, y + 8, width, height, '#D9DED1');
  slide.images.add({
    blob: await fs.readFile(path.join(docs, file)), contentType: 'image/jpeg',
    alt: 'NammaVoice public homepage showing the initial citizen reporting interface',
    position: { left: x, top: y, width, height }, fit: 'contain',
  });
  return height;
}
function band(slide, value, y = 587) {
  box(slide, 'Evidence band', 72, y, 1136, 50, c.pale);
  text(slide, value, 88, y + 14, 1105, 28, { size: 17, bold: true });
}

{
  const s = base('Bengaluru civic reporting', true);
  const cx = 1011, cy = 349;
  for (const d of [418, 342, 262, 182, 104]) {
    circle(s, 'Listening ring', cx - d / 2, cy - d / 2, d, 'none', c.darkLine, 1.4);
  }
  wave(s, 880, cy, [3,7,14,9,22,36,60,42,25,42,75,115,69,112,147,94,55,29,42,72,41,18,29,12,5,3,2], c.leaf);
  circle(s, 'Signal marker', 1108, 222, 10, '#DC9274');
  label(s, 'VOICE-FIRST CIVIC REPORTING', 72, 152, 500, c.leaf);
  headline(s, 'NammaVoice', 66, 181, 730, { size: 100, leading: 112, color: c.paper });
  headline(s, 'A city that listens', 72, 299, 700, { size: 50, color: c.paper });
  body(s, 'Speak about a local problem in your own words.\nGet a structured ticket you can track.', 74, 391, 710, { size: 26, leading: 37, color: c.light });
  label(s, 'NAMMAVOICE HOMEPAGE', 74, 555, 510, c.leaf);
  text(s, 'nammavoice-bengaluru.vercel.app', 74, 581, 510, 33, { size: 21, color: c.paper, link: src.live });
  notes(s, 'NammaVoice is a civic intake and tracking prototype. Homepage: ' + src.live + '\nSource: ' + src.repo);
}
{
  const s = base('The problem');
  headline(s, 'Reporting an issue is a second job.');
  body(s, 'A resident may know exactly what is wrong and still struggle to file a useful report.', 73, 178, 1135, { size: 23 });
  const friction = [
    ['Describe the issue', 'A resident may speak Kannada,\nTelugu, Hindi or mix languages.\nTyping into a structured form\nadds work at the point of need.'],
    ['Locate it clearly', 'A landmark can be easier to\nname aloud than to enter as a\nformal address. A vague report\nmakes triage harder.'],
    ['Find out what happened', 'Neighbours can report the same\nfault separately. A resident still\nneeds a ticket and a way to\ncheck its status.'],
  ];
  friction.forEach(([title, description], i) => {
    const x = 72 + i * 390;
    line(s, 'Column rule', x, 284, 354);
    label(s, ['LANGUAGE', 'LOCATION', 'FOLLOW-UP'][i], x, 308, 350);
    lines(s, title, x, 341, 355, { family: type.serif, size: 28 });
    body(s, description, x, 400, 350);
  });
  note(s, 'Problem framing for the target users. Validate task friction and completion rates during the pilot.', 72, 611, 1080);
  notes(s, 'These are product problem hypotheses, not claims from completed user research.');
}
{
  const s = base('The solution');
  headline(s, 'From familiar speech to a trackable ticket.');
  body(s, 'The citizen can speak or type in Kannada, Telugu, Hindi, English or code-mixed speech.', 72, 178, 1136, { size: 23 });
  const entries = [
    ['Speak or type', 'Describe the fault and where it\nhappened in your own words.'],
    ['Build a civic record', 'The app identifies the issue type,\nkeeps the stated place and picks\nthe corresponding department.'],
    ['Get a ticket ID', 'Check written status by ID or\nhear it read aloud when browser\nor provider speech is available.'],
  ];
  entries.forEach(([title, description], i) => {
    const x = 72 + i * 390;
    label(s, ['INPUT', 'CLASSIFICATION', 'FOLLOW-UP'][i], x, 299, 350);
    lines(s, title, x, 329, 355, { family: type.serif, size: 30 });
    line(s, 'Step underline', x, 381, 350);
    body(s, description, x, 399, 350);
  });
  band(s, 'If the category or place is unclear, the app asks a follow-up before creating a ticket.');
  notes(s, 'Current product workflow. Demo ticket status is administered inside NammaVoice. Source: ' + src.repo);
}
{
  const s = base('The product');
  headline(s, 'NammaVoice Homepage');
  note(s, 'https://nammavoice-bengaluru.vercel.app', 72, 163, 467, src.live);
  const rows = [
    ['Citizen reporting and tracking', 'Log potholes, overflowing garbage or failed\nstreetlights. Add a photo or video and keep\nthe ticket ID for status lookup.'],
    ['Nearby reports stay linked', 'Same category within 30 m with coordinates.\nAn admin can merge candidates while each\ncitizen keeps their original ticket.'],
    ['Civic Desk', 'Review filters, the ticket map and queue.\nAdvance statuses in the simulated demo.'],
  ];
  rows.forEach(([title, description], i) => {
    const top = 206 + 128 * i;
    line(s, 'Workflow rule', 72, top, 464);
    lines(s, title, 72, top + 13, 465, { family: type.serif, size: 26 });
    body(s, description, 72, top + 48, 476, { size: 19, leading: 25 });
  });
  const height = await screen(s, 'screenshot-homepage.jpg', 583, 185, 625);
  note(s, 'The public homepage opens on the citizen reporting view.', 583, 196 + height, 624);
  note(s, 'Administrative updates are simulated inside NammaVoice. No live municipal portal is connected.', 72, 615, 1120);
  notes(s, 'Homepage screenshot in the repository docs. Homepage: ' + src.live + '\nSource: ' + src.repo);
}
{
  const s = base('Who we serve');
  headline(s, 'Start in Bengaluru, one community at a time.');
  body(s, 'First users are residents who prefer speaking, resident welfare associations (RWAs),\nand civic volunteers who help organise local reports.', 72, 180, 1120, { size: 23, leading: 31 });
  const metrics = [
    ['8.44 million', 'City population baseline', '2011 Census count for BBMP\nand its outgrowths.'],
    ['~422,000', 'Illustrative reachable residents', '8,443,675 × 5% assumed reach.\nScenario for community channels.'],
    ['2,000', 'Pilot contact target', '10 communities × 200 residents.\nContacts to reach, with opt-in.'],
  ];
  metrics.forEach(([big, title, description], i) => {
    const x = 72 + i * 390;
    line(s, 'Metric rule', x, 302, 350);
    headline(s, big, x, 327, 355, { size: 49 });
    label(s, title, x, 408, 350);
    body(s, description, x, 444, 350, { size: 18, leading: 27 });
  });
  note(s, 'Reach and pilot contact figures are planning assumptions. Active users and revenue are unmeasured.', 72, 582, 1136);
  note(s, 'Population source: NITI Aayog Urban Reforms Agenda, citing Census of India 2011', 72, 617, 735, src.census);
  note(s, 'Census District Handbook, Table 44', 829, 617, 380, src.city);
  notes(s, 'Market arithmetic: 8,443,675 × 0.05 = 422,183.75, presented as about 422,000; 10 × 200 = 2,000 contacts. Neither is traction. Census geography is Bengaluru city, not the larger metro. Sources: ' + src.census + '\n' + src.city);
}
{
  const s = base('The technology');
  headline(s, 'How speech becomes a ticket');
  const stack = [
    ['Capture and reply', 'Bodhan indic-transcribe converts audio to text.\nBodhan indic-speak reads replies when enabled.'],
    ['Understand the report', 'OpenRouter can run Google Gemma 4 31B IT.\nA deterministic classifier handles the fallback.'],
    ['Call civic tools', 'The Model Context Protocol (MCP) tools list\ncategories, find duplicates, create records\nand look up status. They also run over stdio.'],
    ['Serve and store', 'React/Vite and Leaflet, Python/FastAPI, plus\nSQLite or PostgreSQL with PostGIS. Vercel\nhosts the public demo and can store media.'],
  ];
  stack.forEach(([title, description], i) => {
    const x = 72 + (i % 2) * 584;
    const y = 195 + Math.floor(i / 2) * 186;
    line(s, 'Stack rule', x, y, 552);
    lines(s, title, x, y + 21, 552, { family: type.serif, size: 31 });
    body(s, description, x, y + 73, 552, { size: 20, leading: 28 });
  });
  band(s, 'The server assigns ticket IDs. Map coordinates require a recorded source.', 554);
  note(s, 'Public demo snapshot, 30 Nov 2026: Bodhan and OpenRouter are disabled. Text reporting is available.', 72, 619, 1136);
  notes(s, 'MCP allows list_civic_categories, find_duplicate_complaints, create_civic_complaint and get_complaint_status for citizen interaction. Other server tools list recent complaints and duplicate clusters. PostGIS uses ST_DWithin and SQLite uses Haversine. Verified public capability status may differ from code-configured providers. Source: ' + src.repo);
}
{
  const s = base('Dependencies and resilience');
  headline(s, 'Reporting stays open when providers are down.');
  const headers = ['SERVICE', 'REFERENCE PRICING', 'IMPLEMENTED FALLBACK'];
  const xs = [72, 294, 677], ws = [200, 356, 531];
  headers.forEach((value, i) => label(s, value, xs[i], 190, ws[i]));
  const rows = [
    ['Bodhan speech', 'INR 0.10 per audio minute\nINR 6 per 10,000 TTS characters', 'Browser recognition and read-aloud where\nsupported. Typed input and written status.'],
    ['OpenRouter Gemma', 'Example: $0.10 / $0.34 per 1M\ninput / output tokens', 'Deterministic category and location rules.\nThe app shows a fallback notice.'],
    ['Vercel Blob / DB', 'Blob Hobby includes 1 GB storage\nand 10 GB transfer per month.', 'Local attachments and SQLite for demos.\nServerless temporary files can disappear.'],
  ];
  rows.forEach((row, i) => {
    const y = 224 + i * 79;
    line(s, 'Dependency rule', 72, y, 1136);
    row.forEach((value, j) => body(s, value, xs[j], y + 15, ws[j], { size: 19, leading: 25, color: j ? c.soft : c.ink, bold: j === 0 }));
  });
  line(s, 'Dependency rule', 72, 461, 1136);
  body(s, 'Example for 1,000 reports: 15 seconds of audio and 200 reply characters each ≈ INR 145 for speech.\nAt 2,000 input and 400 output tokens per report, model calls add ≈ $0.34 before retries or hosting.', 72, 481, 1136, { size: 18, leading: 25, color: c.ink });
  body(s, 'If prices rise, evaluate self-hosted speech or an alternate model. Use persistent PostGIS for a live pilot.', 72, 552, 1136, { size: 18 });
  note(s, 'Bodhan pricing', 72, 615, 156, src.bodhan);
  note(s, 'OpenRouter model pricing', 245, 615, 230, src.openrouter);
  note(s, 'Vercel Blob pricing', 489, 615, 194, src.vercel);
  note(s, 'Rates are indicative and vary by provider.', 726, 615, 482);
  notes(s, 'Pricing observed or cited 30 November 2026. Speech math: 1,000 × 0.25 min × INR 0.10 = INR 25; 1,000 × 200 chars / 10,000 × INR 6 = INR 120. Model math: 2M × $0.10 plus 0.4M × $0.34 = $0.336, based on the listed CoreWeave rate. This excludes hosting, database, storage, retries, provider margins, and taxes. Sources: ' + src.bodhan + '\n' + src.openrouter + '\n' + src.vercel);
}
{
  const s = base('The launch plan');
  headline(s, 'Recruit the first users through neighbourhoods.');
  body(s, 'Proposed 90-day Bengaluru pilot with opt-in residents and community organisers.', 72, 180, 1136, { size: 23 });
  const plan = [
    ['Weeks 1–2', 'Recruit', 'Invite RWA committees and civic\nvolunteer groups in two localities.\nRun short multilingual interviews\nand recruit resident testers.'],
    ['Weeks 3–6', 'Run assisted trials', 'Use QR cards at meetings, community\nWhatsApp groups and walk-throughs.\nCompare voice and text completion\nand have coordinators verify routing.'],
    ['Weeks 7–12', 'Measure and expand', 'Review time to file, completion and\nduplicate precision. Expand toward\nten communities if the data supports it.\nExplore authorised referral routes.'],
  ];
  plan.forEach(([time, title, description], i) => {
    const x = 72 + i * 390;
    line(s, 'Pilot rule', x, 271, 350);
    label(s, time.toUpperCase(), x, 295, 350);
    lines(s, title, x, 328, 360, { family: type.serif, size: 29 });
    body(s, description, x, 390, 355, { size: 19, leading: 29 });
  });
  band(s, 'Potential outreach: RWA federations, local civic organisations and municipal ward teams.');
  notes(s, 'The outreach targets, timelines and milestones are proposals. No partnership, pilot participation or traction is claimed.');
}
{
  const s = base('Roadmap and sustainability');
  headline(s, 'Pilot results should guide expansion.');
  const rows = [
    ['Near term', 'Make the pilot safe to operate', 'Add operator authentication, permission controls and retention policies.\nMeasure language coverage, reporting completion and duplicate accuracy.'],
    ['After the pilot', 'Prepare for more communities', 'Adopt persistent PostGIS and monitored media storage. Add ward-level views\nand explore authorised routing only through approved partnerships.'],
    ['Sustainability', 'Test who will pay for operations', 'Keep reporting free for residents. Test paid onboarding, reporting and support\nwith RWAs or civic organisations. Consider grants for public-interest pilots.'],
  ];
  rows.forEach(([timeline, title, description], i) => {
    const y = 192 + i * 139;
    line(s, 'Roadmap rule', 72, y, 1136);
    label(s, timeline.toUpperCase(), 72, y + 24, 194);
    lines(s, title, 284, y + 18, 895, { family: type.serif, size: 28 });
    body(s, description, 284, y + 64, 895, { size: 20, leading: 27 });
  });
  notes(s, 'Roadmap and revenue propositions are hypotheses. PostGIS support exists in the code; this plan calls for using a persistent PostGIS service in deployment.');
}
{
  const s = base('The vision', true);
  headline(s, 'A city that listens', 72, 151, 1100, { size: 76, leading: 85, color: c.paper });
  body(s, 'Anyone should be able to report a civic problem in the language they use every day\nand have a clear way to follow what happens next.', 76, 278, 1110, { size: 26, leading: 39, color: c.light });
  wave(s, 79, 437, [3,10,19,11,28,55,78,48,31,54,92,63,28,43,74,50,24,16,10,3,2], c.leaf);
  line(s, 'Link rule', 75, 516, 1133, c.darkLine);
  label(s, 'NAMMAVOICE HOMEPAGE', 76, 544, 420, c.leaf);
  label(s, 'READ THE SOURCE', 582, 544, 613, c.leaf);
  text(s, 'nammavoice-bengaluru.vercel.app', 76, 574, 474, 34, { size: 22, color: c.paper, link: src.live });
  text(s, 'github.com/lucky07-07/nammavoice-civic-voice-platform', 582, 574, 626, 35, { size: 20, color: c.paper, link: src.repo });
  notes(s, 'Try the public demo or inspect the repository. Public demo: ' + src.live + '\nRepository: ' + src.repo);
}

await fs.mkdir(work, { recursive: true });
for (const [index, slide] of deck.slides.items.entries()) {
  try {
    const preview = await deck.export({ slide, format: 'png', scale: 1 });
    await fs.writeFile(path.join(work, 'pptx-' + String(index + 1).padStart(2, '0') + '.png'), new Uint8Array(await preview.arrayBuffer()));
  } catch (error) {
    console.warn('Artifact preview unavailable, export continues: ' + error.message);
    break;
  }
}
const artifact = await PresentationFile.exportPptx(deck);
const draft = path.join(work, 'nammavoice-pitch-deck.pptx');
await artifact.save(draft);
await fs.copyFile(draft, path.join(output, 'nammavoice-pitch-deck.pptx'));
