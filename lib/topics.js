// Topics a household can tick instead of finding feed addresses and channels:
// each one names headline feeds (Headlines widget) and YouTube channels (Video
// clips: their latest videos; Live TV: whatever they are streaming live now).
//
// Only well-known national sources: nothing local, so this public list says
// nothing about where anyone lives. Houses add their own local stations under
// "Your channels" / feed rows. Channel ids were checked against each channel's
// own page and feed title (2026-12-12); a channel that disappears just shows
// as not answering.
const NPR = (n) => `https://feeds.npr.org/${n}/rss.xml`;

const TOPICS = {
  news: { name: "U.S. news", feeds: [NPR(1001)], channels: [
    ["UCBi2mrWuNuyYy4gbM6fU18Q", "ABC News"], ["UCeY0bbntWzzVIaj2z3QigXg", "NBC News"],
    ["UC8p1vwvWtl6T73JiExfWs1g", "CBS News"], ["UCJg9wBPyKMNA5sRDnvzmkdg", "LiveNOW from FOX"]] },
  world: { name: "World", feeds: [NPR(1004), "https://feeds.bbci.co.uk/news/world/rss.xml"], channels: [
    ["UC16niRr50-MSBwiO3YDb3RA", "BBC News"], ["UChqUTb7kYRX8-EiaN3XFrSQ", "Reuters"], ["UC52X5wxOL_s5yw0dQk7NtgA", "Associated Press"]] },
  sports: { name: "Sports", feeds: [NPR(1055), "https://www.espn.com/espn/rss/news"], channels: [
    ["UCiWLfSweyRNmLpgEHekhoAg", "ESPN"], ["UCDVYQ4Zhbm3S2dlz7P1GBDg", "NFL"], ["UCWJ2lWNubArHWmf3FIHbfcQ", "NBA"],
    ["UCoLrcjPV5PbUrUyXq5mjc_A", "MLB"], ["UCqFMzb-4AUf6WAIbl132QKA", "NHL"]] },
  science: { name: "Science & space", feeds: [NPR(1007), "https://feeds.bbci.co.uk/news/science_and_environment/rss.xml"], channels: [
    ["UCLA_DiR1FfKNvjuUpBHmylQ", "NASA"], ["UCZYTClx2T1of7BRZ86-8fow", "SciShow"], ["UCHnyfMqiRRG1u-2MsSQLbXA", "Veritasium"]] },
  tech: { name: "Technology", feeds: [NPR(1019), "https://feeds.bbci.co.uk/news/technology/rss.xml"], channels: [
    ["UCftwRNsjfRo08xYE31tkiyw", "WIRED"], ["UCBJycsmduvYEL83R_U4JriQ", "Marques Brownlee"]] },
  business: { name: "Business & money", feeds: [NPR(1006)], channels: [["UCvJJ_dzjViJCoLf5uKUTwoA", "CNBC"]] },
  health: { name: "Health", feeds: [NPR(1128)], channels: [] },
  entertainment: { name: "Entertainment", feeds: [NPR(1008)], channels: [
    ["UCdtXPiqI2cLorKaPrfpKc4g", "Entertainment Tonight"], ["UCVr-TwiGNnveWyOouIyz2fQ", "Extra"]] },
  cooking: { name: "Food & cooking", feeds: [NPR(1053)], channels: [
    ["UCbpMy0Fg74eXXkvxJrtEn3w", "Bon Appétit"], ["UCRIZtPl9nb9RiXc9btSTQNw", "Food Wishes"]] },
  nature: { name: "Nature & animals", feeds: [NPR(1025)], channels: [
    ["UCpVm7bg6pXKo1Pr6k5kxG9A", "National Geographic"], ["UCwmZiChSryoWQCZMIQezgTg", "BBC Earth"]] },
  home: { name: "Home & DIY", feeds: [], channels: [
    ["UCUtWNBWbFL9We-cdXkiAuJA", "This Old House"], ["UCI4I6ldZ0jWe7vXpUVeVcpg", "Household Hacker"]] },
  explainers: { name: "Explainers", feeds: [], channels: [["UCLXo7UDZvByw2ixzpQCufnA", "Vox"]] }
};

const CHANNEL = /^UC[0-9A-Za-z_-]{22}$/;
const videoFeed = (id) => `https://www.youtube.com/feeds/videos.xml?channel_id=${id}`;

// "UC…", or any YouTube address containing /channel/UC… -> the id, else "".
function channelId(s) {
  const t = String(s || "").trim();
  if (CHANNEL.test(t)) return t;
  const m = /youtube\.com\/channel\/(UC[0-9A-Za-z_-]{22})(?:[/?#]|$)/i.exec(t);
  return m ? m[1] : "";
}

const TOPIC_OPTIONS = Object.entries(TOPICS).map(([id, t]) => [id, t.name]);

// What screens get under data.topics: names, feeds and channels per topic.
function topicsSnapshot() {
  const out = {};
  for (const [id, t] of Object.entries(TOPICS)) out[id] = { name: t.name, feeds: t.feeds.slice(), channels: t.channels.map(([cid, name]) => ({ id: cid, name })) };
  return out;
}

module.exports = { TOPICS, TOPIC_OPTIONS, topicsSnapshot, channelId, videoFeed, CHANNEL };
