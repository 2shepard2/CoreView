// The widget catalog: one table that the editor builds its forms from and the
// server validates every saved view against.
//
// Geometry: x, y, w, h are percentages of the screen (0-100). Text sizes are
// percentages of the screen height, so a view looks the same on any display
// with the same shape.
//
// minChrome is the oldest Chromium the widget's display code runs on. The
// shared renderer is ES5, so everything here runs on the bedroom frame
// (Chrome 44). A future widget that needs a newer engine (video, maps) sets a
// higher number and Studio greys it out for older displays.

const { TOPIC_OPTIONS, TOPICS, channelId, videoFeed } = require("./topics");
const { LEAGUE_OPTIONS, LEAGUES } = require("./scores");
const COLOR = /^#[0-9a-fA-F]{6}$/;
const BOARD = /^[a-z0-9-]{1,32}$/;
const ALIGN = { kind: "select", options: [["left", "Left"], ["center", "Center"], ["right", "Right"]] };

const STYLE_FIELDS = [
  { key: "textColor", label: "Text colour", kind: "color", default: "" },
  { key: "shadow", label: "Text shadow (for text over photos)", kind: "toggle", default: true },
  { key: "bg", label: "Box colour", kind: "color", default: "#000000" },
  { key: "bgOpacity", label: "Box opacity %", kind: "number", min: 0, max: 100, step: 5, default: 0 },
  { key: "radius", label: "Corner rounding", kind: "number", min: 0, max: 10, step: 0.5, default: 1.5 },
  { key: "padding", label: "Padding", kind: "number", min: 0, max: 10, step: 0.5, default: 1 }
];

// Household widgets (sizes follow the original house board app: at size 1.04
// on a 1080x1920 screen, 1em is the board's 20px). Cards default to the
// board's see-through panel; small tiles to its lighter inset tile.
const withDefaults = (fields, d) => fields.map((f) => ({ ...f, default: d[f.key] ?? f.default }));
const OUTLINE = { key: "outline", label: "Thin outline", kind: "toggle", default: true };
const CARD_FIELDS = withDefaults([...STYLE_FIELDS, OUTLINE], { shadow: false, bg: "#121622", bgOpacity: 42, radius: 1.77, padding: 1.5 });
const TILE_FIELDS = withDefaults([...STYLE_FIELDS, OUTLINE], { shadow: false, bg: "#ffffff", bgOpacity: 6, radius: 1.25, padding: 0.6, outline: false });
const PEOPLE_ROW = [
  { key: "entity", label: "Person", kind: "entity", domain: "person", default: "" },
  { key: "name", label: "Name (blank = HA name)", kind: "text", default: "" },
  { key: "color", label: "Colour", kind: "color", default: "#4f8cff" }
];
// Topics (lib/topics.js) instead of feed addresses and channel ids.
const TOPICS_FIELD = (d) => ({ key: "topics", label: "Topics", kind: "rows", max: 12, fields: [
  { key: "topic", label: "Topic", kind: "select", options: TOPIC_OPTIONS, default: "news" }
], default: d });
const CHANNELS_FIELD = { key: "channels", label: "Your own YouTube channels (local stations, favourites)", kind: "rows", max: 10, fields: [
  { key: "channel", label: "Channel id (UC…) or its youtube.com/channel/… address", kind: "text", default: "" },
  { key: "name", label: "Name on screen", kind: "text", default: "" }
], default: [] };
// Every channel a widget follows: its topics' channels, then its own.
function widgetChannels(p) {
  const out = [], seen = new Set();
  const add = (id, name) => { if (id && !seen.has(id)) { seen.add(id); out.push({ id, name }); } };
  for (const r of p.topics || []) for (const [id, name] of (TOPICS[r.topic] || { channels: [] }).channels) add(id, name);
  for (const r of p.channels || []) add(channelId(r.channel), r.name || "");
  return out;
}
const SIZE = (d = 1.04) => ({ key: "size", label: "Text size", kind: "number", min: 0.4, max: 8, step: 0.02, default: d });
const WIDGETS = {
  photos: {
    name: "Photo slideshow", icon: "🖼", minChrome: 44,
    description: "Photos from an Immich album or the photos folder, with a gentle fade.",
    size: { w: 100, h: 100 },
    fields: [
      { key: "albumId", label: "Album", kind: "album", default: "" },
      { key: "interval", label: "Seconds per photo", kind: "number", min: 5, max: 3600, step: 5, default: 20 },
      { key: "order", label: "Order", kind: "select", options: [["shuffle", "Shuffle"], ["newest", "Newest first"], ["oldest", "Oldest first"]], default: "shuffle" },
      { key: "fit", label: "Fit", kind: "select", options: [["cover", "Fill the box (crop)"], ["contain", "Whole photo (bars)"], ["smart", "Fill landscape, whole portrait"]], default: "smart" },
      { key: "caption", label: "Caption", kind: "select", options: [["none", "None"], ["date", "Date"], ["date_place", "Date and place"], ["corner", "Place or month, top left, with a label"]], default: "none" },
      { key: "captionLabel", label: "Caption label (e.g. Grandma's Photos)", kind: "text", default: "" },
      { key: "captionSize", label: "Caption size", kind: "number", min: 1, max: 10, step: 0.5, default: 2.6 },
      { key: "fridgeBoard", label: "Mix in fridge drawings from drawing board (its name; blank = none)", kind: "text", default: "" },
      { key: "frame", label: "Frame", kind: "select", options: [["none", "None"], ["polaroid", "Polaroid, taped on"]], default: "none" },
      { key: "shade", label: "Darken the top and bottom (for text on top)", kind: "toggle", default: false },
      { key: "tapView", label: "Tapping it opens view", kind: "view", default: "" }
    ]
  },
  clock: {
    name: "Clock", icon: "🕒", minChrome: 44,
    description: "Time, with the date if you like.",
    size: { w: 30, h: 18 },
    fields: [
      { key: "format", label: "Format", kind: "select", options: [["12", "12-hour"], ["24", "24-hour"]], default: "12" },
      { key: "showAmPm", label: "Show AM/PM", kind: "toggle", default: true },
      { key: "showSeconds", label: "Show seconds", kind: "toggle", default: false },
      { key: "showDate", label: "Show date", kind: "toggle", default: true },
      { key: "dateStyle", label: "Date style", kind: "select", options: [["long", "Monday, October 5"], ["short", "Mon, Oct 5"]], default: "long" },
      { key: "look", label: "Look", kind: "select", options: [["plain", "Plain"], ["elegant", "Elegant (thin headline font, small AM/PM)"], ["bold", "Bold (heavy numbers, small AM/PM)"]], default: "plain" },
      { key: "size", label: "Size", kind: "number", min: 2, max: 60, step: 0.5, default: 11 },
      { key: "align", label: "Align", ...ALIGN, default: "left" },
      ...STYLE_FIELDS
    ]
  },
  text: {
    name: "Text", icon: "🔤", minChrome: 44,
    description: "A title, a message, anything you type.",
    size: { w: 40, h: 12 },
    fields: [
      { key: "text", label: "Text", kind: "textarea", default: "Hello" },
      { key: "size", label: "Size", kind: "number", min: 1, max: 60, step: 0.5, default: 6 },
      { key: "weight", label: "Weight", kind: "select", options: [["400", "Regular"], ["600", "Semi-bold"], ["700", "Bold"]], default: "600" },
      { key: "breathe", label: "Gently pulse (for a hint)", kind: "toggle", default: false },
      { key: "align", label: "Align", ...ALIGN, default: "left" },
      ...STYLE_FIELDS
    ]
  },
  weather: {
    name: "Weather", icon: "⛅", minChrome: 44,
    description: "Current temperature and conditions from Home Assistant.",
    size: { w: 22, h: 14 },
    fields: [
      { key: "entity", label: "Weather entity", kind: "entity", domain: "weather", default: "" },
      { key: "show", label: "Show", kind: "select", options: [["temp_condition", "Temperature and conditions"], ["temp_text", "Temperature and conditions, no icon"], ["temp", "Temperature only"]], default: "temp_condition" },
      { key: "size", label: "Size", kind: "number", min: 2, max: 40, step: 0.5, default: 8 },
      { key: "align", label: "Align", ...ALIGN, default: "right" },
      ...STYLE_FIELDS
    ]
  },
  entity: {
    name: "Home Assistant tile", icon: "🏠", minChrome: 44,
    description: "Any Home Assistant sensor or state: doors, laundry, temperatures.",
    size: { w: 24, h: 14 },
    fields: [
      { key: "entity", label: "Entity", kind: "entity", default: "" },
      { key: "label", label: "Label (blank = HA name)", kind: "text", default: "" },
      { key: "showUnit", label: "Show unit", kind: "toggle", default: true },
      { key: "size", label: "Size", kind: "number", min: 1, max: 40, step: 0.5, default: 5 },
      { key: "align", label: "Align", ...ALIGN, default: "left" },
      { key: "attribute", label: "Show an attribute instead (e.g. current_temperature)", kind: "text", default: "" },
      { key: "words", label: "On / off words", kind: "select", options: [["auto", "Automatic"], ["door", "Open / Closed"], ["lock", "Unlocked / Locked"], ["presence", "Home / Away"], ["onoff", "On / Off"]], default: "auto" },
      { key: "staleHours", label: "Treat as old after hours (0 = never)", kind: "number", min: 0, max: 72, step: 1, default: 0 },
      { key: "staleText", label: "Show this when old", kind: "text", default: "" },
      ...STYLE_FIELDS.map((f) => (f.key === "bgOpacity" ? { ...f, default: 45 } : f))
    ]
  },
  calendar: {
    name: "Calendar", icon: "📅", minChrome: 44, interactive: true,
    description: "Today and tomorrow, or a rolling month. Can add and erase events.",
    size: { w: 45, h: 40 },
    fields: [
      { key: "calendars", label: "Calendars", kind: "rows", max: 8, fields: [
        { key: "entity", label: "Calendar", kind: "entity", domain: "calendar", default: "" },
        { key: "name", label: "Name", kind: "text", default: "" },
        { key: "color", label: "Colour", kind: "color", default: "#7fe0a1" },
        { key: "birthdays", label: "Birthdays (shows the next one)", kind: "toggle", default: false }
      ], default: [] },
      { key: "layout", label: "Layout", kind: "select", options: [["agenda", "Today and tomorrow"], ["month", "Rolling weeks"]], default: "agenda" },
      { key: "weeks", label: "Weeks (rolling weeks)", kind: "number", min: 2, max: 6, step: 1, default: 5 },
      { key: "maxItems", label: "Most events shown (today and tomorrow)", kind: "number", min: 2, max: 20, step: 1, default: 7 },
      { key: "showBirthday", label: "Show the next birthday", kind: "toggle", default: true },
      { key: "allowAdd", label: "Allow adding events from the screen", kind: "toggle", default: false },
      { key: "allowErase", label: "Allow erasing events from the screen", kind: "toggle", default: false },
      SIZE(),
      ...CARD_FIELDS
    ]
  },
  people: {
    name: "Who's home", icon: "👪", minChrome: 44,
    description: "Family members with their pictures, home or away.",
    size: { w: 60, h: 14 },
    fields: [
      { key: "people", label: "People", kind: "rows", max: 10, fields: PEOPLE_ROW, default: [] },
      { key: "showStatus", label: "Show where and since when", kind: "toggle", default: true },
      SIZE(),
      ...withDefaults(CARD_FIELDS, { bgOpacity: 0, outline: false, padding: 0 })
    ]
  },
  todo: {
    name: "To-do list", icon: "🛒", minChrome: 44, interactive: true,
    description: "A Home Assistant to-do list, like the shopping list. Tap to open it, or show the whole list.",
    size: { w: 40, h: 12 },
    fields: [
      { key: "entity", label: "List", kind: "entity", domain: "todo", default: "" },
      { key: "look", label: "Show", kind: "select", options: [["tile", "A card (tap to open the list)"], ["list", "The whole list (tap an item to check it off)"]], default: "tile" },
      { key: "title", label: "Title", kind: "text", default: "Shopping list" },
      { key: "icon", label: "Icon", kind: "text", default: "🛒" },
      { key: "preview", label: "Items shown on the card", kind: "number", min: 0, max: 10, step: 1, default: 4 },
      { key: "allowAdd", label: "Allow adding items", kind: "toggle", default: true },
      { key: "allowCheck", label: "Allow checking items off", kind: "toggle", default: true },
      SIZE(),
      ...TILE_FIELDS
    ]
  },
  chores: {
    name: "Kids' chores", icon: "🧹", minChrome: 44, interactive: true,
    description: "One chip per kid with their Home Assistant chore list. Tap a kid to check things off.",
    size: { w: 60, h: 12 },
    fields: [
      { key: "title", label: "Title", kind: "text", default: "Chores" },
      { key: "kids", label: "Kids", kind: "rows", max: 8, fields: [
        { key: "entity", label: "Chore list", kind: "entity", domain: "todo", default: "" },
        { key: "name", label: "Name", kind: "text", default: "" },
        { key: "person", label: "Person (for the picture)", kind: "entity", domain: "person", optional: true, default: "" },
        { key: "color", label: "Colour", kind: "color", default: "#ffb257" }
      ], default: [] },
      { key: "allowCheck", label: "Allow checking chores off", kind: "toggle", default: true },
      { key: "allowAdd", label: "Allow adding a chore", kind: "toggle", default: true },
      { key: "footer", label: "Reminder next to the count", kind: "text", default: "by 5 PM" },
      { key: "chipLayout", label: "Kid chips", kind: "select", options: [["stacked", "Picture above the name"], ["row", "Picture beside the name"]], default: "stacked" },
      SIZE(),
      ...CARD_FIELDS
    ]
  },
  since: {
    name: "Time since", icon: "⏱", minChrome: 44, interactive: true,
    description: "How long since something happened (the dogs went out), with a reminder ring and a button.",
    size: { w: 40, h: 12 },
    fields: [
      { key: "entity", label: "Last time (date/time helper)", kind: "entity", domain: "input_datetime", default: "" },
      { key: "intervalEntity", label: "Reminder minutes (number helper, optional)", kind: "entity", domain: "input_number", default: "" },
      { key: "interval", label: "Reminder minutes (if no helper)", kind: "number", min: 5, max: 1440, step: 5, default: 90 },
      { key: "icon", label: "Icon", kind: "text", default: "🐕" },
      { key: "label", label: "Label", kind: "text", default: "Dogs out" },
      { key: "dueLabel", label: "Label when overdue", kind: "text", default: "Dogs need out" },
      { key: "script", label: "Button runs (script)", kind: "entity", domain: "script", default: "" },
      { key: "buttonLabel", label: "Button label", kind: "text", default: "They just went out" },
      SIZE(),
      ...TILE_FIELDS
    ]
  },
  button: {
    name: "Button", icon: "🔘", minChrome: 44, interactive: true,
    description: "Start a script or a vacuum from the screen, with its status underneath.",
    size: { w: 30, h: 12 },
    fields: [
      { key: "action", label: "What it does", kind: "select", options: [["script", "Run a script"], ["vacuum", "Vacuum: start / send home"], ["toggle", "Turn on / off"],
        ["view", "Go to another view"], ["kids", "Grandkids mode: on with a tap, off with the screen's PIN"]], default: "script" },
      { key: "entity", label: "Script, vacuum or switch", kind: "entity", default: "" },
      { key: "view", label: "View to go to", kind: "view", default: "" },
      { key: "icon", label: "Icon", kind: "text", default: "🤖" },
      { key: "label", label: "Label (blank = HA name)", kind: "text", default: "" },
      { key: "labelOn", label: "Label while Grandkids mode is on", kind: "text", default: "" },
      { key: "pinOwner", label: "Whose PIN turns Grandkids mode off (shown on the keypad, e.g. Grandma)", kind: "text", default: "" },
      { key: "look", label: "Look", kind: "select", options: [["tile", "Tile with status"], ["pill", "Dark pill"], ["pill-light", "Light pill, orange outline"], ["soft", "Soft pill, centered, filling the space"]], default: "tile" },
      { key: "tone", label: "Soft pill colour", kind: "select", options: [["gold", "Warm gold"], ["silver", "Silver"]], default: "gold" },
      { key: "glyph", label: "Soft pill icon", kind: "select", options: [["", "None"], ["calendar", "Calendar"], ["tv", "TV"], ["home", "Home"], ["back", "Back arrow"], ["photos", "Photos"], ["music", "Music"], ["list", "List"], ["star", "Star"]], default: "" },
      { key: "ring", label: "Show a ring counting down to the idle view", kind: "toggle", default: false },
      { key: "confirm", label: "Ask before doing it", kind: "toggle", default: true },
      SIZE(),
      ...TILE_FIELDS
    ]
  },
  climate: {
    name: "Thermostats", icon: "🌡", minChrome: 44, interactive: true,
    description: "Each thermostat's temperature and humidity, with Off / Cool / Heat and − / + for the target.",
    size: { w: 48, h: 40 },
    fields: [
      { key: "title", label: "Heading", kind: "text", default: "Climate" },
      { key: "items", label: "Thermostats", kind: "rows", max: 6, fields: [
        { key: "entity", label: "Thermostat", kind: "entity", domain: "climate", default: "" },
        { key: "name", label: "Name (blank = HA name)", kind: "text", default: "" }
      ], default: [] },
      SIZE(),
      ...CARD_FIELDS
    ]
  },
  sky: {
    name: "Sky", icon: "🌅", minChrome: 44,
    description: "A sky that follows the real sunrise and sunset, with the moon, a 12-hour temperature ribbon and one useful weather line.",
    size: { w: 100, h: 30 },
    fields: [
      { key: "entity", label: "Weather entity", kind: "entity", domain: "weather", default: "" },
      { key: "sun", label: "Sun entity", kind: "entity", domain: "sun", default: "sun.sun" },
      { key: "showWeather", label: "Show temperature and conditions", kind: "toggle", default: true },
      { key: "showRibbon", label: "Show the 12-hour ribbon", kind: "toggle", default: true },
      { key: "showTip", label: "Show the weather line", kind: "toggle", default: true },
      { key: "backdrop", label: "Paint the sky behind the whole screen", kind: "toggle", default: true },
      SIZE()
    ]
  },
  daybreak: {
    name: "Daybreak", icon: "🌄", minChrome: 44,
    description: "A quiet landscape: the sun crosses the sky from sunrise to sunset at home, then the moon (in its real phase) takes over until morning. The temperature sits in the corner.",
    size: { w: 100, h: 100 },
    fields: [
      { key: "entity", label: "Weather entity", kind: "entity", domain: "weather", default: "" },
      { key: "scene", label: "Landscape", kind: "select", options: [["desert", "Desert valley"], ["tide", "Tide pools"], ["pines", "Blue pines"], ["mesa", "Painted mesa"], ["dunes", "Silk dunes"], ["marsh", "Salt marsh"], ["glacier", "Glacier sound"], ["canyon", "Red canyon"]], default: "desert" },
      { key: "showConditions", label: "Show conditions and today's high and low", kind: "toggle", default: true },
      SIZE(1)
    ]
  },
  cameras: {
    name: "Who came by", icon: "🎥", minChrome: 44, interactive: true,
    description: "Recent Frigate events (snapshots and clips), never a live stream.",
    size: { w: 100, h: 18 },
    fields: [
      { key: "cameras", label: "Cameras", kind: "rows", max: 12, fields: [
        { key: "camera", label: "Frigate camera", kind: "camera", default: "" },
        { key: "name", label: "Name", kind: "text", default: "" }
      ], default: [] },
      { key: "count", label: "Snapshots shown", kind: "number", min: 1, max: 8, step: 1, default: 5 },
      { key: "title", label: "Heading", kind: "text", default: "Who came by" },
      { key: "note", label: "Note beside the heading", kind: "text", default: "saved camera events · nothing streams" },
      SIZE(),
      ...CARD_FIELDS
    ]
  },
  panel: {
    name: "Card", icon: "🗂", minChrome: 44,
    description: "A see-through card with a heading, to group the widgets you place on top of it.",
    size: { w: 40, h: 30 },
    fields: [
      { key: "look", label: "Look", kind: "select", options: [["card", "See-through card"], ["whiteboard", "Whiteboard (metal frame, faint old writing)"]], default: "card" },
      { key: "title", label: "Heading", kind: "text", default: "House" },
      { key: "note", label: "Note beside the heading", kind: "text", default: "" },
      SIZE(),
      ...CARD_FIELDS
    ]
  },
  status: {
    name: "Status tile", icon: "🫧", minChrome: 44,
    description: "Several things in one tile, quiet until one is busy: the washer and dryer.",
    size: { w: 32, h: 5 },
    fields: [
      { key: "title", label: "Title", kind: "text", default: "Laundry" },
      { key: "icon", label: "Icon", kind: "text", default: "🫧" },
      { key: "idleText", label: "When nothing is going on", kind: "text", default: "All quiet" },
      { key: "items", label: "Things", kind: "rows", max: 6, fields: [
        { key: "entity", label: "Busy flag (on = running)", kind: "entity", default: "" },
        { key: "status", label: "Status text (e.g. 'Washer finished at 10:35 AM')", kind: "entity", optional: true, default: "" },
        { key: "name", label: "Name", kind: "text", default: "" }
      ], default: [] },
      { key: "staleHours", label: "Ignore anything older than (hours)", kind: "number", min: 1, max: 72, step: 1, default: 12 },
      SIZE(),
      ...TILE_FIELDS
    ]
  },
  wbcal: {
    name: "Whiteboard calendar", icon: "🗓", minChrome: 44, interactive: true,
    description: "Five rolling weeks in marker, made for a grandparent's frame. Tap a day to see it; press and hold to write or erase; bring back what was erased.",
    size: { w: 77, h: 89 },
    fields: [
      { key: "calendars", label: "Markers (calendars)", kind: "rows", max: 6, fields: [
        { key: "entity", label: "Calendar", kind: "entity", domain: "calendar", default: "" },
        { key: "name", label: "Marker name (e.g. Me, Family)", kind: "text", default: "" },
        { key: "color", label: "Marker colour", kind: "color", default: "#6a3fa6" },
        { key: "birthdays", label: "Birthdays", kind: "toggle", default: false }
      ], default: [] },
      { key: "allowAdd", label: "Allow writing on it", kind: "toggle", default: true },
      { key: "allowErase", label: "Allow erasing (and bringing back)", kind: "toggle", default: true },
      { key: "owner", label: "Who to ask while Grandkids mode is on (e.g. Grandma)", kind: "text", default: "" },
      { key: "quickPicks", label: "Quick picks (comma separated; end with … to open the keyboard)", kind: "text", default: "Doctor, Hair, Church, Lunch with…, Call…, Birthday, Pick up meds, Grandkids over" },
      SIZE(2.08)
    ]
  },
  sticky: {
    name: "Sticky note", icon: "🗒", minChrome: 44,
    description: "A yellow note: today's plans, tomorrow's first one, and the next birthday.",
    size: { w: 33, h: 27 },
    fields: [
      { key: "calendars", label: "Calendars", kind: "rows", max: 6, fields: [
        { key: "entity", label: "Calendar", kind: "entity", domain: "calendar", default: "" },
        { key: "name", label: "Marker name (e.g. Me, Family)", kind: "text", default: "" },
        { key: "color", label: "Marker colour", kind: "color", default: "#6a3fa6" },
        { key: "birthdays", label: "Birthdays", kind: "toggle", default: false }
      ], default: [] },
      { key: "title", label: "Title", kind: "text", default: "Today" },
      { key: "emptyText", label: "When nothing is planned", kind: "text", default: "Nothing planned. Enjoy it!" },
      { key: "birthdayDays", label: "Show a birthday this many days ahead", kind: "number", min: 0, max: 60, step: 1, default: 10 },
      SIZE(2.08)
    ]
  },
  drawing: {
    name: "Drawing board", icon: "🖍", minChrome: 44, interactive: true,
    description: "A full whiteboard to draw on: a grown-ups' page and a Play page with big markers, rainbow and stamps.",
    size: { w: 100, h: 100 },
    fields: [
      { key: "board", label: "Board name (the drawing preview and photos use it)", kind: "text", default: "whiteboard" },
      { key: "notesTitle", label: "Grown-ups' page", kind: "text", default: "Notes" },
      { key: "playTitle", label: "Play page", kind: "text", default: "Play" },
      { key: "notesColors", label: "Grown-ups' marker colours", kind: "text", default: "#6a3fa6, #1d8a4b, #c8282b, #22262b" },
      { key: "allowFridge", label: "\"Put it on the fridge\" button", kind: "toggle", default: true },
      { key: "backView", label: "Back button goes to view", kind: "view", default: "" },
      { key: "backLabel", label: "Back button label", kind: "text", default: "‹ Calendar" },
      SIZE(2.08)
    ]
  },
  drawtile: {
    name: "Drawing preview", icon: "🖼", minChrome: 44,
    description: "A small tile with the latest drawing; tap it to open the drawing board.",
    size: { w: 19, h: 60 },
    fields: [
      { key: "board", label: "Board name", kind: "text", default: "whiteboard" },
      { key: "title", label: "Title", kind: "text", default: "Whiteboard" },
      { key: "view", label: "Tapping it opens view", kind: "view", default: "" },
      SIZE(2.08)
    ]
  },
  station: {
    name: "The Station", icon: "🚉", minChrome: 44,
    description: "The lab as a railway: trains visit each stop and wait where something needs a look.",
    size: { w: 100, h: 100 },
    fields: [
      { key: "title", label: "Title", kind: "text", default: "The Station" },
      { key: "sun", label: "Sun (night lighting)", kind: "entity", domain: "sun", optional: true, default: "sun.sun" },
      SIZE(2)
    ]
  },
  terrarium: {
    name: "Terrarium", icon: "🌿", minChrome: 44, interactive: true,
    description: "The lab at a glance as a living terrarium: a plant per Proxmox host, fireflies for services, the tank pool as water. Tap a plant or the fireflies for details.",
    size: { w: 100, h: 100 },
    fields: [
      { key: "title", label: "Title", kind: "text", default: "Terrarium" },
      { key: "precious", label: "Service that blooms (the one that matters)", kind: "text", default: "immich" },
      { key: "hotTemp", label: "A host is hot from (°C)", kind: "number", min: 50, max: 110, step: 1, default: 85 },
      { key: "busyCpu", label: "A host is busy from (CPU %)", kind: "number", min: 10, max: 100, step: 5, default: 75 },
      SIZE(2.03)
    ]
  },
  aquarium: {
    name: "Aquarium", icon: "🐠", minChrome: 44,
    description: "The house as a living fish tank: people are fish (out = a boat on the surface), doors and windows are clams that open and bubble, the inside temperature tints the water, the weather shows above the surface, and a leak or smoke alarm clouds the water red.",
    size: { w: 100, h: 100 },
    fields: [
      { key: "title", label: "Title", kind: "text", default: "Aquarium" },
      { key: "people", label: "People (fish while home, a boat when out)", kind: "rows", max: 8, fields: PEOPLE_ROW, default: [] },
      { key: "openings", label: "Doors and windows (clams)", kind: "rows", max: 8, fields: [
        { key: "entity", label: "Door, window, garage or lock", kind: "entity", default: "" },
        { key: "name", label: "Name (blank = HA name)", kind: "text", default: "" }
      ], default: [] },
      { key: "alarms", label: "Alarms that cloud the water (leak, smoke, CO)", kind: "rows", max: 8, fields: [
        { key: "entity", label: "Sensor", kind: "entity", domain: "binary_sensor", default: "" },
        { key: "name", label: "Name (blank = HA name)", kind: "text", default: "" }
      ], default: [] },
      { key: "inside", label: "Inside temperature (tints the water)", kind: "entity", domain: "sensor", default: "", optional: true },
      { key: "coolBelow", label: "Water looks cool below", kind: "number", min: -20, max: 100, step: 1, default: 68 },
      { key: "warmAbove", label: "Water looks warm above", kind: "number", min: -20, max: 110, step: 1, default: 77 },
      { key: "weather", label: "Weather (the sky above the surface)", kind: "entity", domain: "weather", default: "", optional: true },
      { key: "sun", label: "Day and night", kind: "entity", domain: "sun", default: "sun.sun", optional: true },
      SIZE(2)
    ]
  },
  sports: {
    name: "Team scores", icon: "🏈", minChrome: 44,
    description: "How the family's teams are doing, from Home Assistant's Team Tracker sensors: the next game and when it is on TV, a LIVE score while they play, and the final score after. A plain grey line when there is no game this week or Home Assistant can't be heard.",
    size: { w: 50, h: 60 },
    fields: [
      { key: "teams", label: "Teams (one Team Tracker sensor each)", kind: "rows", max: 6, fields: [
        { key: "entity", label: "Team Tracker sensor", kind: "entity", domain: "sensor", default: "" },
        { key: "name", label: "Name (blank = team name)", kind: "text", default: "" }
      ], default: [] },
      { key: "layout", label: "Layout", kind: "select", options: [["list", "All teams, one row each"], ["spotlight", "One big card (a live game first)"]], default: "list" },
      SIZE(1.6)
    ]
  },
  nowshowing: {
    name: "Now showing", icon: "🎬", minChrome: 44,
    description: "A movie-theatre poster for what was just added to Jellyfin (movies, and new episodes by show), switching to what someone is watching while it plays.",
    size: { w: 100, h: 100 },
    fields: [
      { key: "mode", label: "Show", kind: "select", options: [["both", "Recently added, and what's playing"], ["recent", "Recently added only"], ["playing", "Only what's playing"]], default: "both" },
      { key: "include", label: "Recently added", kind: "select", options: [["all", "Movies and shows"], ["movies", "Movies"], ["shows", "Shows"]], default: "all" },
      { key: "count", label: "How many to rotate through", kind: "number", min: 1, max: 24, step: 1, default: 12 },
      { key: "days", label: "Only things added in the last (days, 0 = any)", kind: "number", min: 0, max: 365, step: 1, default: 30 },
      { key: "interval", label: "Seconds per title", kind: "number", min: 5, max: 600, step: 5, default: 20 },
      { key: "plot", label: "Show the plot", kind: "toggle", default: true },
      { key: "backdrop", label: "Backdrop art behind it", kind: "toggle", default: true },
      SIZE(2.8)
    ]
  },
  music: {
    name: "Music player", icon: "🎵", minChrome: 44, interactive: true,
    description: "Plays your music library out of this screen's own speaker: play, pause, skip, search, and ask for new songs that download on their own (needs Navidrome, and Soulbeet for requests, in Settings).",
    size: { w: 45, h: 40 },
    fields: [
      { key: "title", label: "Title", kind: "text", default: "Music" },
      { key: "requests", label: "Let people ask for new songs", kind: "toggle", default: true },
      { key: "volume", label: "Starting volume (%)", kind: "number", min: 5, max: 100, step: 5, default: 60 },
      { key: "accent", label: "Accent colour", kind: "color", default: "#8e6bff" },
      SIZE(2.4)
    ]
  },
  map: {
    name: "Map: radar or traffic", icon: "🗺️", minChrome: 44,
    description: "A dark street map around home with the weather radar loop (the last 50 minutes, US only) or live traffic (needs a TomTom key in Settings).",
    size: { w: 40, h: 45 },
    fields: [
      { key: "layer", label: "Show", kind: "select", options: [["radar", "Weather radar"], ["traffic", "Live traffic"]], default: "radar" },
      { key: "center", label: "Centre on (a Home Assistant zone)", kind: "entity", domain: "zone", default: "zone.home" },
      { key: "zoom", label: "Zoom (6 = the region, 8 = the metro, 11 = the neighbourhood)", kind: "number", min: 3, max: 15, step: 1, default: 8 },
      { key: "loop", label: "Play the radar loop", kind: "toggle", default: true },
      { key: "homeDot", label: "Mark the centre with a dot", kind: "toggle", default: true },
      { key: "title", label: "Title (optional)", kind: "text", default: "" },
      { key: "radius", label: "Corner rounding", kind: "number", min: 0, max: 10, step: 0.5, default: 1.5 },
      SIZE(1.6)
    ]
  },
  ticker: {
    name: "Ticker", icon: "📜", minChrome: 44,
    description: "A strip of scores and headlines scrolling past, like the bottom of a sports channel: games on now first (your teams first), then today's finals and what's coming up with the time and TV channel, then headlines for the topics you tick.",
    size: { w: 100, h: 7 },
    fields: [
      { key: "leagues", label: "Leagues", kind: "rows", max: 9, fields: [
        { key: "league", label: "League", kind: "select", options: LEAGUE_OPTIONS, default: "nfl" }
      ], default: [{ league: "nfl" }, { league: "nba" }] },
      { key: "teams", label: "Your teams, first and highlighted (short names as on a scoreboard, e.g. PHX, ARI)", kind: "text", default: "" },
      { key: "onlyTeams", label: "Only show your teams' games", kind: "toggle", default: false },
      TOPICS_FIELD([]),
      { key: "headlines", label: "Headlines per topic", kind: "number", min: 1, max: 10, step: 1, default: 3 },
      { key: "speed", label: "Scroll speed", kind: "number", min: 1, max: 10, step: 1, default: 4 },
      { key: "bg", label: "Background", kind: "color", default: "#0d1117" },
      { key: "bgOpacity", label: "Background opacity (%)", kind: "number", min: 0, max: 100, step: 5, default: 90 },
      SIZE(2.6)
    ]
  },
  livetv: {
    name: "Live TV", icon: "📺", minChrome: 80, interactive: true,
    description: "Live streams from YouTube channels (news, NASA, sports, your local stations) for the topics you tick. Plays the first channel that's live; tap a channel to switch. Starts muted with captions unless you say otherwise.",
    size: { w: 60, h: 50 },
    fields: [
      TOPICS_FIELD([{ topic: "news" }]),
      CHANNELS_FIELD,
      { key: "sound", label: "Start with the sound on", kind: "toggle", default: false },
      { key: "captions", label: "Captions", kind: "toggle", default: true },
      { key: "buttons", label: "Channel buttons under the picture", kind: "toggle", default: true },
      { key: "keepMinutes", label: "A touch on the picture keeps this view on screen for (minutes)", kind: "number", min: 1, max: 240, step: 1, default: 30 },
      SIZE(1.8)
    ]
  },
  clips: {
    name: "Video clips", icon: "🎬", minChrome: 80, interactive: true,
    description: "The latest videos from YouTube channels for the topics you tick (highlights, news, recipes), newest first. Tap one to watch it big.",
    size: { w: 60, h: 50 },
    fields: [
      { key: "title", label: "Title", kind: "text", default: "Latest clips" },
      TOPICS_FIELD([{ topic: "news" }]),
      CHANNELS_FIELD,
      { key: "count", label: "How many clips", kind: "number", min: 1, max: 24, step: 1, default: 6 },
      { key: "maxAgeHours", label: "Hide clips older than (hours)", kind: "number", min: 1, max: 720, step: 1, default: 72 },
      { key: "sound", label: "Play with the sound on", kind: "toggle", default: true },
      ...CARD_FIELDS,
      SIZE(1.8)
    ]
  },
  webpage: {
    name: "Web page", icon: "🌐", minChrome: 44, interactive: true,
    description: "Shows a website you pick (a calendar app, a live stream) and lets people use it by touch. Some sites refuse to be shown inside another page; those stay blank.",
    size: { w: 100, h: 100 },
    fields: [
      { key: "url", label: "Website address (https://...)", kind: "url", default: "" },
      { key: "zoom", label: "Zoom (%): smaller fits more of the site", kind: "number", min: 50, max: 200, step: 5, default: 100 },
      { key: "backView", label: "Back button goes to view", kind: "view", default: "" },
      { key: "backLabel", label: "Back button label", kind: "text", default: "‹ Home" },
      { key: "backCorner", label: "Back button corner", kind: "select", options: [["bl", "Bottom left"], ["br", "Bottom right"], ["tl", "Top left"], ["tr", "Top right"]], default: "bl" },
      { key: "keepMinutes", label: "A touch on the site keeps this view on screen for (minutes)", kind: "number", min: 1, max: 60, step: 1, default: 5 },
      { key: "reloadMinutes", label: "Reload the site every (minutes, 0 = never; skipped while someone is using it)", kind: "number", min: 0, max: 1440, step: 5, default: 0 },
      SIZE(2.08)
    ]
  },
  countdown: {
    name: "Countdown", icon: "🗓", minChrome: 44,
    description: "Counts the days to something the family is waiting for (a trip, a birthday, a big game launch), then celebrates on the day.",
    size: { w: 100, h: 100 },
    fields: [
      { key: "title", label: "What it's for", kind: "text", default: "The big day" },
      { key: "date", label: "Date (year-month-day, like 2026-12-25)", kind: "text", default: "" },
      { key: "time", label: "Time on the day (24-hour, like 18:30; blank = from midnight)", kind: "text", default: "" },
      { key: "doneText", label: "Words on the day", kind: "text", default: "It's here!" },
      { key: "style", label: "Look", kind: "select", options: [["neon", "Neon sunset coast"], ["plain", "Plain text (for over photos)"]], default: "neon" },
      SIZE(1)
    ]
  },
  visualizer: {
    name: "Music visualizer", icon: "🎶", minChrome: 44,
    description: "The song playing on the house speakers, drawn as it plays: the album cover bursting with sound, glowing bars or a flight through the stars. Tap it for the next look. Needs a music feed (MUSIC_FEED_URL), such as Music Assistant's.",
    size: { w: 100, h: 100 },
    fields: [
      { key: "style", label: "Look", kind: "select", options: [["mix", "Surprise me (a new look every song)"], ["pulse", "Album pulse"], ["bars", "Glowing bars"], ["warp", "Star flight"]], default: "mix" },
      { key: "palette", label: "Colours", kind: "select", options: [["cover", "From the album cover"], ["neon", "Neon (pink, cyan)"], ["sunset", "Sunset"], ["ocean", "Ocean"], ["violet", "Violet"]], default: "cover" },
      { key: "showTitle", label: "Show the song and artist", kind: "toggle", default: true },
      { key: "nudge", label: "Timing (ms): raise it if the picture runs ahead of the sound, lower it if it lags", kind: "number", min: -2000, max: 2000, step: 10, default: 0 },
      SIZE(4)
    ]
  },
  ambient: {
    name: "Ambient", icon: "🌌", minChrome: 44,
    description: "A slow full-screen animation for a screen that sits idle: northern lights, a lava lamp or drifting stars. Put a clock on top.",
    size: { w: 100, h: 100 },
    fields: [
      { key: "style", label: "Look", kind: "select", options: [["aurora", "Northern lights"], ["lava", "Lava lamp"], ["stars", "Drifting stars"]], default: "aurora" },
      { key: "palette", label: "Colours", kind: "select", options: [["aurora", "Aurora (green, blue, violet)"], ["sunset", "Sunset"], ["ocean", "Ocean"], ["halloween", "Halloween"], ["holiday", "Holiday (red, green, gold)"]], default: "aurora" },
      { key: "speed", label: "Speed (1 = very slow, 10 = lively)", kind: "number", min: 1, max: 10, step: 1, default: 5 }
    ]
  },
  drives: {
    name: "Drive times", icon: "🚗", minChrome: 44,
    description: "Minutes from home with live traffic to the places your household drives to (work, school, the store). Each place reads a Home Assistant travel-time sensor (Waze Travel Time, Google Travel Time) or asks TomTom (needs a TomTom key in Settings).",
    size: { w: 34, h: 50 },
    fields: [
      { key: "title", label: "Title", kind: "text", default: "Drive times" },
      { key: "rows", label: "Places", kind: "rows", max: 12, fields: [
        { key: "who", label: "Who (groups rows)", kind: "text", default: "" },
        { key: "label", label: "Place name", kind: "text", default: "" },
        { key: "to", label: "Where: a travel-time sensor (sensor.waze_...), or for TomTom a zone (zone.office), \"lat,lon\" or an address", kind: "text", default: "" }
      ], default: [] },
      ...CARD_FIELDS,
      SIZE(1.6)
    ]
  },
  news: {
    name: "Headlines", icon: "📰", minChrome: 44,
    description: "Headlines from news websites you pick (their RSS or Atom feed address), newest first, as a list or one at a time. Screens show text only; if a site doesn't answer, the screen says so.",
    size: { w: 40, h: 50 },
    fields: [
      { key: "title", label: "Title", kind: "text", default: "Headlines" },
      { key: "feeds", label: "News feeds", kind: "rows", max: 6, fields: [
        { key: "url", label: "Feed address (https://...)", kind: "text", default: "" },
        { key: "label", label: "Short name (blank = the feed's own name)", kind: "text", default: "" }
      ], default: [] },
      TOPICS_FIELD([]),
      { key: "layout", label: "Layout", kind: "select", options: [["list", "List of headlines"], ["ticker", "One headline at a time"]], default: "list" },
      { key: "count", label: "How many headlines", kind: "number", min: 1, max: 12, step: 1, default: 5 },
      { key: "seconds", label: "Seconds per headline (one at a time)", kind: "number", min: 4, max: 120, step: 1, default: 12 },
      { key: "maxAgeHours", label: "Hide headlines older than (hours)", kind: "number", min: 1, max: 720, step: 1, default: 48 },
      ...CARD_FIELDS,
      SIZE(2.4)
    ]
  },
  gas: {
    name: "Gas prices", icon: "⛽", minChrome: 44,
    description: "Regular and premium prices at nearby stations from Home Assistant (the GasBuddy integration), cheapest first, with the best price in each column highlighted.",
    size: { w: 34, h: 30 },
    fields: [
      { key: "title", label: "Title", kind: "text", default: "Gas prices" },
      { key: "rows", label: "Stations", kind: "rows", max: 8, fields: [
        { key: "label", label: "Name", kind: "text", default: "" },
        { key: "regular", label: "Regular price sensor", kind: "entity", domain: "sensor", default: "" },
        { key: "premium", label: "Premium price sensor (optional)", kind: "entity", domain: "sensor", default: "", optional: true }
      ], default: [] },
      { key: "regularLabel", label: "Regular column heading", kind: "text", default: "Regular 87" },
      { key: "premiumLabel", label: "Premium column heading", kind: "text", default: "Premium 91" },
      { key: "sort", label: "Sort cheapest regular first", kind: "toggle", default: true },
      ...CARD_FIELDS,
      SIZE(1.6)
    ]
  },
  icons: {
    name: "Status icons", icon: "🚪", minChrome: 44,
    description: "A row of small icons: doors, locks, the garage, a temperature. Turns yellow when something is open. A \"Matrix\" icon opens a sheet to play with the Matrix (text, effects) until it sits idle.",
    size: { w: 32, h: 5 },
    fields: [
      { key: "items", label: "Icons", kind: "rows", max: 8, fields: [
        { key: "entity", label: "Entity (not needed for Matrix)", kind: "entity", default: "", optional: true },
        { key: "name", label: "Name", kind: "text", default: "" },
        { key: "kind", label: "Kind", kind: "select", options: [["door", "Door"], ["garage", "Garage door"], ["lock", "Lock"], ["temp", "Temperature"], ["matrix", "Matrix (play button)"]], default: "door" }
      ], default: [] },
      { key: "playMinutes", label: "Matrix play ends after this many idle minutes", kind: "number", min: 1, max: 60, step: 1, default: 10 },
      SIZE()
    ]
  }
};

const VIEW_FIELDS = [
  { key: "background", label: "Background", kind: "color", default: "#0b0f14" },
  { key: "textColor", label: "Text colour", kind: "color", default: "#ffffff" },
  { key: "font", label: "Font", kind: "select", options: [["sans", "Sans"], ["manrope", "Manrope (rounded)"], ["nunito", "Nunito (friendly)"], ["serif", "Serif"], ["mono", "Monospace"], ["condensed", "Condensed"]], default: "sans" },
  { key: "accentFont", label: "Headline font (clock, temperatures, event titles)", kind: "select", options: [["", "Same as the text"], ["fraunces", "Fraunces (elegant serif)"], ["serif", "Serif"]], default: "" },
  // section/note: a heading the editor draws above this field.
  { key: "touchView", label: "A tap anywhere switches to", kind: "view", default: "",
    section: "While this view is on screen",
    note: "These say where the screen goes from here. To come back here from another view, open that view and pick this one under \"If nobody touches it\"." },
  { key: "idleView", label: "If nobody touches it, switch to", kind: "view", default: "" },
  { key: "idleSeconds", label: "…after this many seconds", kind: "number", min: 10, max: 3600, step: 10, default: 60 },
  { key: "wakeOn", label: "When one of these opens or turns on (a door, a motion sensor)…", kind: "rows", max: 6, fields: [
    { key: "entity", label: "Entity", kind: "entity", default: "" }
  ], default: [] },
  { key: "wakeView", label: "…switch to (that view's \"If nobody touches it\" brings the screen back here)", kind: "view", default: "" }
];

const MAX_WIDGETS = 40;

function defaultsFor(type) {
  const out = {};
  for (const f of WIDGETS[type].fields) out[f.key] = Array.isArray(f.default) ? [] : f.default;
  return out;
}

// A website address for a screen to show: http(s) only, no user:password, at most 500 characters.
function cleanUrl(v) {
  const t = String(v || "").trim();
  if (!t || t.length > 500) return "";
  try {
    const u = new URL(t);
    return (u.protocol === "https:" || u.protocol === "http:") && !u.username && !u.password ? u.href : "";
  } catch (_e) { return ""; }
}

function cleanField(f, v) {
  switch (f.kind) {
    case "number": {
      const n = Number(v);
      if (!Number.isFinite(n)) return f.default;
      return Math.min(f.max, Math.max(f.min, Math.round(n * 100) / 100));
    }
    case "toggle": return v === true || v === false ? v : f.default;
    case "color": return v === "" && f.default === "" ? "" : COLOR.test(String(v)) ? String(v).toLowerCase() : f.default;
    case "select": return f.options.some(([val]) => val === v) ? v : f.default;
    case "album": return /^[0-9a-f-]{36}$/.test(String(v)) ? String(v) : "";
    case "entity": {
      const s = String(v === undefined ? f.default : v || "");
      if (!/^[a-z_]+\.[a-z0-9_]+$/.test(s) || s.length > 120) return "";
      return f.domain && !s.startsWith(f.domain + ".") ? "" : s;
    }
    case "url": return cleanUrl(v);
    case "view": return v === "main" || /^view-[0-9a-f]{10}$/.test(String(v || "")) ? String(v) : "";
    case "camera": return /^[A-Za-z0-9_-]{1,64}$/.test(String(v || "")) ? String(v) : "";
    case "rows": {
      const rows = Array.isArray(v) ? v.slice(0, f.max || 10) : [];
      return rows.map((r) => {
        const out = {};
        for (const sub of f.fields) out[sub.key] = cleanField(sub, r && typeof r === "object" ? r[sub.key] : undefined);
        return out;
      }).filter((r) => f.fields.every((sub) => sub.optional || !["entity", "camera"].includes(sub.kind) || r[sub.key]));
    }
    case "text": return String(v ?? f.default).slice(0, 200);
    case "textarea": return String(v ?? f.default).slice(0, 2000);
    default: return f.default;
  }
}

const pct = (v, lo, hi, d) => {
  const n = Number(v);
  return Number.isFinite(n) ? Math.min(hi, Math.max(lo, Math.round(n * 100) / 100)) : d;
};

// Turn whatever the editor sent into a well-formed view. Unknown widget types
// and properties are dropped; numbers are clamped.
function cleanView(input) {
  const v = input && typeof input === "object" ? input : {};
  const out = {
    aspect: { w: pct(v.aspect && v.aspect.w, 100, 8000, 1280), h: pct(v.aspect && v.aspect.h, 100, 8000, 800) },
    widgets: []
  };
  for (const f of VIEW_FIELDS) out[f.key] = cleanField(f, v[f.key]);
  const seen = new Set();
  for (const w of Array.isArray(v.widgets) ? v.widgets.slice(0, MAX_WIDGETS) : []) {
    if (!w || !WIDGETS[w.type]) continue;
    let id = /^[A-Za-z0-9_-]{1,40}$/.test(String(w.id)) ? String(w.id) : null;
    if (!id || seen.has(id)) id = "w" + Math.random().toString(36).slice(2, 10);
    seen.add(id);
    const props = {};
    const given = w.props && typeof w.props === "object" ? w.props : {};
    for (const f of WIDGETS[w.type].fields) props[f.key] = cleanField(f, given[f.key]);
    const width = pct(w.w, 1, 100, 30), height = pct(w.h, 1, 100, 20);
    out.widgets.push({
      id, type: w.type, props,
      x: pct(w.x, -50, 100, 0), y: pct(w.y, -50, 100, 0), w: width, h: height
    });
  }
  return out;
}

function blankView() {
  return cleanView({
    aspect: { w: 1280, h: 800 },
    widgets: [
      { id: "photos", type: "photos", x: 0, y: 0, w: 100, h: 100, props: defaultsFor("photos") },
      { id: "clock", type: "clock", x: 3, y: 4, w: 34, h: 20, props: defaultsFor("clock") }
    ]
  });
}

// What a display needs for a given view: Home Assistant states, Immich
// albums, and household data keys (lib/household.js) with what feeds them.
function viewNeeds(view) {
  const entities = new Set(), albums = new Set(), data = new Set(), people = new Set();
  const calendars = new Map(), todos = new Set(), forecasts = new Set(), cameras = {}, boards = new Set(), drives = new Set(), news = new Set(), live = new Set(), scores = new Set();
  let music = "";
  const entityFields = (fields, props) => {
    for (const f of fields) {
      if (f.kind === "entity" && props[f.key]) entities.add(props[f.key]);
      if (f.kind === "rows") for (const r of props[f.key] || []) entityFields(f.fields, r);
    }
  };
  if (view) entityFields(VIEW_FIELDS, view);
  for (const w of (view && view.widgets) || []) {
    const spec = WIDGETS[w.type], p = w.props;
    if (!spec) continue;
    entityFields(spec.fields, p);
    if (p.albumId) albums.add(p.albumId);
    if (w.type === "wbcal" || w.type === "sticky") for (const c of p.calendars || []) {
      calendars.set(c.entity, calendars.get(c.entity) || c.birthdays);
      data.add("cal:" + c.entity);
    }
    for (const b of [w.type === "drawing" || w.type === "drawtile" ? p.board : "", w.type === "photos" ? p.fridgeBoard : ""]) if (BOARD.test(b || "")) boards.add(b);
    if (w.type === "terrarium" || w.type === "station") data.add("lab");
    if (w.type === "nowshowing") data.add("jellyfin");
    if (w.type === "news") {
      // Only addresses saved in a view are ever fetched (never one a screen asks for).
      for (const r of p.feeds || []) if (/^https?:\/\//i.test((r.url || "").trim())) { news.add(r.url.trim()); data.add("news"); }
      for (const r of p.topics || []) if (TOPICS[r.topic]) { data.add("topics"); for (const u of TOPICS[r.topic].feeds) { news.add(u); data.add("news"); } }
    }
    if (w.type === "ticker") {
      for (const r of p.leagues || []) if (LEAGUES[r.league]) { scores.add(r.league); data.add("scores"); }
      for (const r of p.topics || []) if (TOPICS[r.topic]) { data.add("topics"); for (const u of TOPICS[r.topic].feeds) { news.add(u); data.add("news"); } }
    }
    // Video clips read the channels' video feeds through the news reader; Live TV asks lib/live.js.
    if (w.type === "clips" || w.type === "livetv") {
      data.add("topics");
      for (const c of widgetChannels(p)) {
        if (w.type === "clips") { news.add(videoFeed(c.id)); data.add("news"); }
        else { live.add(c.id); data.add("live"); }
      }
    }
    if (w.type === "music") music = music === "request" || p.requests !== false ? "request" : "play";
    if (w.type === "drives") {
      data.add("drives");
      // Home and any zone destinations: Studio has to follow those zones in HA.
      entities.add("zone.home");
      for (const r of p.rows || []) if (r.to && r.to.trim()) {
        drives.add(r.to.trim());
        if (/^(zone|sensor)\.[a-z0-9_]+$/.test(r.to.trim())) entities.add(r.to.trim());
      }
    }
    if (w.type === "calendar") for (const c of p.calendars || []) {
      calendars.set(c.entity, calendars.get(c.entity) || c.birthdays);
      data.add("cal:" + c.entity);
    }
    if (w.type === "todo" && p.entity) { todos.add(p.entity); data.add("todo:" + p.entity); }
    if (w.type === "chores") for (const k of p.kids || []) {
      todos.add(k.entity); data.add("todo:" + k.entity);
      if (k.person) people.add(k.person);
    }
    if (w.type === "people") for (const r of p.people || []) people.add(r.entity);
    if (w.type === "sky" && p.entity) { forecasts.add(p.entity); data.add("fc:" + p.entity); }
    if (w.type === "daybreak") {
      // Sun and moon are worked out on the screen from Home Assistant's home location.
      entities.add("zone.home");
      if (p.entity) { forecasts.add(p.entity); data.add("fc:" + p.entity); }
    }
    if (w.type === "cameras" && (p.cameras || []).length) {
      for (const c of p.cameras) cameras[c.camera] = c.name || c.camera;
      data.add("cams");
    }
  }
  for (const e of entities) if (e.startsWith("calendar.")) entities.delete(e);
  return {
    viz: ((view && view.widgets) || []).some((w) => w.type === "visualizer"),
    entities: [...entities], albums: [...albums], data: [...data], people: [...people],
    calendars: [...calendars].map(([entity, birthdays]) => ({ entity, birthdays: Boolean(birthdays) })),
    todos: [...todos], forecasts: [...forecasts], cameras, boards: [...boards], drives: [...drives], news: [...news], live: [...live], scores: [...scores],
    music,
    maps: ((view && view.widgets) || []).filter((w) => w.type === "map").map((w) => w.props.layer)
  };
}

// Each link out of a view and what makes it: the view's own tap/idle setting,
// or a widget's "view" field (named by the widget).
const VIEW_LINK_NAMES = { touchView: "tap anywhere", idleView: "idle return", wakeView: "door opens" };
// "main" (the screen's own main view) is not a link: the screen already has it.
function viewLinkDetails(view) {
  const out = [];
  if (!view) return out;
  const real = (to) => to && to !== "main";
  for (const f of VIEW_FIELDS) if (f.kind === "view" && real(view[f.key])) out.push({ to: view[f.key], by: VIEW_LINK_NAMES[f.key] || f.label });
  for (const w of view.widgets || []) {
    const spec = WIDGETS[w.type];
    for (const f of (spec && spec.fields) || []) if (f.kind === "view" && real(w.props[f.key])) out.push({ to: w.props[f.key], by: spec.name });
  }
  return out;
}

// Views a view can lead to: its tap/idle views and widgets' "view" fields.
function viewLinks(view) {
  return [...new Set(viewLinkDetails(view).map((l) => l.to))];
}

// Widgets in a view that a display with this Chromium version cannot run.
function unsupportedFor(view, chrome) {
  if (!chrome) return [];
  return ((view && view.widgets) || [])
    .filter((w) => WIDGETS[w.type].minChrome > chrome)
    .map((w) => ({ id: w.id, type: w.type, needs: WIDGETS[w.type].minChrome }));
}

function catalog() {
  return { widgets: WIDGETS, viewFields: VIEW_FIELDS, maxWidgets: MAX_WIDGETS };
}

module.exports = { widgetChannels, WIDGETS, VIEW_FIELDS, cleanView, blankView, defaultsFor, viewNeeds, viewLinks, viewLinkDetails, unsupportedFor, catalog };
