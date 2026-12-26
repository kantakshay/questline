// The first missions every student sees, for a fresh database. `npm run seed` only inserts
// missing quests (by slug); it never overwrites existing ones. To change a quest that is
// already in the database, use mission control (/admin/quests), not this file.
//
// templateRepo is the Gitea "owner/name" each student's repo will be copied from.
// The template repos themselves are created in M3 (enrollment).
//
// Two tracks, frontend first. sortOrder leaves gaps (10, 20, 30 / 110, 120, 130) so a new
// mission can be slotted between two others later without renumbering everything.

const starterQuests = [
  // ---- Frontend track: HTML, CSS and JavaScript in the browser ----
  {
    slug: 'agent-dossier',
    title: 'Agent Dossier',
    track: 'frontend',
    language: 'javascript',
    difficulty: 'beginner',
    xp: 100,
    templateRepo: 'questline-templates/agent-dossier',
    sortOrder: 10,
    isPublished: true,
    briefing: `Agent, every operative needs a dossier, and yours is missing.
Headquarters wants a one-page profile that looks sharp on a laptop and on a phone.

YOUR MISSION
Build your agent dossier page with HTML, CSS and a pinch of JavaScript.

OBJECTIVES
1. index.html uses semantic tags: header, main, section, footer (not a pile of divs).
2. Sections: codename + photo (with alt text), skills list, and "current mission".
3. style.css gives it a clear layout with flexbox or grid, readable fonts and colours.
4. On a narrow screen (under 600px) the layout stacks into one column (use a media query).
5. script.js shows today's date in the footer as "Last updated: <date>".

FIELD INTEL
- Open index.html in your browser; use DevTools device mode to test the phone size.
- document.querySelector and textContent are all the JavaScript you need here.

DEBRIEF
Push your code to your mission repo and open a pull request. A field reviewer will check your work.`,
  },
  {
    slug: 'control-panel',
    title: 'Control Panel',
    track: 'frontend',
    language: 'javascript',
    difficulty: 'beginner',
    xp: 120,
    templateRepo: 'questline-templates/control-panel',
    sortOrder: 20,
    isPublished: true,
    briefing: `Agent, the base's power grid is controlled by hand-written notes. That ends today.
Build the control panel that operators will use to manage power levels.

YOUR MISSION
Build an interactive control panel page with HTML, CSS and plain JavaScript (no frameworks).

OBJECTIVES
1. Show a power level from 0 to 10, starting at 5.
2. Buttons: "+" and "-" change it by 1; "Reset" returns it to 5.
3. The level can never go below 0 or above 10: disable the button that would cross the limit.
4. The display turns red at 0-2, amber at 3-7 and green at 8-10 (toggle CSS classes, not inline styles).
5. Keyboard support: the ArrowUp and ArrowDown keys work like "+" and "-".

FIELD INTEL
- addEventListener('click', ...) and addEventListener('keydown', ...) are your tools.
- Keep the level in one variable, and write one render() function that updates the page from it.

DEBRIEF
Push your code to your mission repo and open a pull request. A field reviewer will check your work.`,
  },
  {
    slug: 'field-roster',
    title: 'Field Roster',
    track: 'frontend',
    language: 'javascript',
    difficulty: 'beginner',
    xp: 150,
    templateRepo: 'questline-templates/field-roster',
    sortOrder: 30,
    isPublished: true,
    briefing: `Agent, headquarters keeps the roster of field agents in a data file, and nobody can read it.
Turn it into a page where command can find any agent in seconds.

YOUR MISSION
Load the agent roster with fetch and display it as a searchable list.

OBJECTIVES
1. Fetch agents.json (provided in your repo) when the page loads.
2. Show each agent's codename, status and location in a list or table.
3. A search box filters the list as you type (codename or location, case-insensitive).
4. While loading, show "Loading roster…". If the fetch fails, show a clear error message instead.
5. If no agent matches the search, show "No agents found".

FIELD INTEL
- fetch('agents.json').then((res) => res.json()) gives you an array of objects.
- Opening the file directly (file://) blocks fetch; run a small local server (for example: npx serve).
- Array.filter and String.includes do the searching.

DEBRIEF
Push your code to your mission repo and open a pull request. A field reviewer will check your work.`,
  },

  // ---- Backend track: Node.js and HTTP servers ----
  {
    slug: 'first-contact',
    title: 'First Contact',
    track: 'backend',
    language: 'javascript',
    difficulty: 'beginner',
    xp: 100,
    templateRepo: 'questline-templates/first-contact',
    sortOrder: 110,
    isPublished: true,
    briefing: `hey Agent, our listening post has been recording radio traffic for three nights straight.
The logs are a mess: thousands of lines, some of them corrupted by static.
Command needs to know who is out there.

YOUR MISSION
Build a Node.js command-line tool that decodes the signal log and reports which stations made contact.

OBJECTIVES
1. Run it as: node decode.js signals.log
2. Each valid line looks like: STATION|TIME|MESSAGE (for example: ECHO-7|02:14|all quiet)
3. Skip blank or corrupted lines without crashing, and count how many you skipped.
4. Print every station with its number of messages, busiest station first.
5. If the log file doesn't exist, print a clear error and exit with code 1.

FIELD INTEL
- fs.readFileSync (or fs.promises.readFile) reads the file; process.argv holds the file name.
- String.split and a Map will do most of the decoding work.

DEBRIEF
Push your code to your mission repo and open a pull request. A field reviewer will check your work.`,
  },
  {
    slug: 'echo-chamber',
    title: 'Echo Chamber',
    track: 'backend',
    language: 'javascript',
    difficulty: 'beginner',
    xp: 120,
    templateRepo: 'questline-templates/echo-chamber',
    sortOrder: 120,
    isPublished: true,
    briefing: `Agent, before we trust any big framework, you need to know what a web server really is underneath.
Build one with nothing but Node.js itself.

YOUR MISSION
Build an HTTP server using only Node's built-in http module (no Express).

OBJECTIVES
1. Run it as: node server.js, listening on port 3000.
2. GET /ping -> 200 with the text "pong".
3. GET /time -> 200 with JSON { "now": "<current time as an ISO string>" } and the right Content-Type header.
4. GET /echo?msg=hello -> 200 with JSON { "echo": "hello" }; a missing msg -> 400 with an error message.
5. Any other path or method -> 404 with JSON { "error": "not found" }.

FIELD INTEL
- http.createServer((req, res) => { ... }) gives you the request and the response.
- new URL(req.url, 'http://localhost') splits the path from the query string.
- Test with your browser or: curl -i http://localhost:3000/ping

DEBRIEF
Push your code to your mission repo and open a pull request. A field reviewer will check your work.`,
  },
  {
    slug: 'relay-station',
    title: 'Relay Station',
    track: 'backend',
    language: 'javascript',
    difficulty: 'intermediate',
    xp: 250,
    templateRepo: 'questline-templates/relay-station',
    sortOrder: 130,
    isPublished: true,
    briefing: `Agent, our field teams can't talk to each other directly anymore.
They need a relay: a small server that accepts a message for one agent and holds it until they collect it.

YOUR MISSION
Build a REST API with Express that relays messages between agents.

OBJECTIVES
1. POST /messages with JSON { "from": "...", "to": "...", "body": "..." }
   -> 201 Created with the stored message, including an id and a sentAt time.
2. GET /messages?to=agent-name -> 200 with every message waiting for that agent.
3. DELETE /messages/:id -> 204 No Content, or 404 if there is no such message.
4. Missing or empty fields -> 400 with an error that says what is wrong.
5. Keep messages in memory (an array is fine for this mission).

FIELD INTEL
- express.json() parses request bodies; req.query and req.params hold the rest.
- Pick status codes on purpose: they are part of your API's contract.

DEBRIEF
Push your code to your mission repo and open a pull request. A field reviewer will check your work.`,
  },
];

module.exports = { starterQuests };
