export default {
  name: "media",
  aliases: ["medias", "feed"],

  async run({ args, reply }) {
    const page = Number(args[0]) || 1;
    const limit = 10;

    if (page < 1) {
      return reply("❌ Page must be greater than 0.");
    }

    try {
      const apiUrl =
        `YOUR_SAFE_MEDIA_API?page=${page}&limit=${limit}`;

      const response = await fetch(apiUrl);
      const data = await response.json();

      if (!data.status) {
        return reply("❌ Failed to fetch media.");
      }

      const items = data.result?.items || [];

      if (!items.length) {
        return reply("📭 No media found.");
      }

      let message = `🎬 *MEDIA FEED*\n`;
      message += `📄 Page: ${page}\n\n`;

      for (const item of items) {
        message += `📌 *${item.title}*\n`;
        message += `⏱️ Duration: ${item.duration || "Unknown"}\n`;
        message += `🎥 Quality: ${item.quality || "Unknown"}\n`;
        message += `🔗 ${item.url}\n\n`;
      }

      message += data.result.has_next_page
        ? `➡️ Next page: !media ${page + 1}`
        : "🏁 End of feed";

      return reply(message);

    } catch (error) {
      console.error("Media API error:", error);
      return reply("❌ An error occurred while fetching media.");
    }
  }
};