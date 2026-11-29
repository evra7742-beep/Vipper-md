export default {
  name: "videosearch",
  aliases: ["vsearch"],

  async run({ args, reply }) {
    const page = Number(args[0]) || 1;
    const limit = 24;

    if (!Number.isInteger(page) || page < 1) {
      return reply("❌ Invalid page number.");
    }

    try {
      const apiUrl =
        `https://obitotechapis.devs.surf/nsfw/home?page=${page}&limit=${limit}`;

      const response = await fetch(apiUrl, {
        headers: {
          Accept: "application/json"
        }
      });

      if (!response.ok) {
        return reply(`❌ API Error: ${response.status}`);
      }

      const data = await response.json();

      if (!data.status || !data.result?.items?.length) {
        return reply("📭 No results found.");
      }

      const items = data.result.items;

      let output = `🎬 *VIDEO FEED*\n`;
      output += `📄 Page: ${page}\n\n`;

      for (const video of items.slice(0, 10)) {
        output += `📌 *${video.title || "Untitled"}*\n`;
        output += `⏱️ Duration: ${video.duration || "Unknown"}\n`;
        output += `🎥 Quality: ${video.quality || "Unknown"}\n`;
        output += `🔗 ${video.url || "No link"}\n\n`;
      }

      if (data.result.has_next_page) {
        output += `➡️ Next page: !videosearch ${page + 1}`;
      } else {
        output += "🏁 End of feed";
      }

      return reply(output);

    } catch (error) {
      console.error("Video API error:", error);
      return reply("❌ Failed to fetch videos.");
    }
  }
};