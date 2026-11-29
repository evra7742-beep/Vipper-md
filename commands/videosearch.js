export default {
  name: "videosearch",
  aliases: ["vsearch"],

  async run({ args, reply }) {
    const query = args.join(" ");

    if (!query) {
      return reply("Usage: !videosearch query");
    }

    try {
      const apiUrl =https://obitotechapis.devs.surf/nsfw/home?page=1&limit=24
        `YOUR_API_URL?q=${encodeURIComponent(query)}`;

      const response = await fetch(apiUrl);
      const data = await response.json();

      if (!data.status || !data.result?.length) {
        return reply("No results found.");
      }

      let output = "🎬 *VIDEO SEARCH RESULTS*\n\n";

      for (const video of data.result.slice(0, 5)) {
        output += `📌 *${video.title}*\n`;
        output += `⏱️ ${video.duration || "Unknown"}\n`;
        output += `🔗 ${video.url}\n\n`;
      }

      await reply(output);
    } catch (error) {
      console.error(error);
      await reply("❌ API request failed.");
    }
  }
};