import http from "node:http";
import {
  Client,
  EmbedBuilder,
  Events,
  GatewayIntentBits,
  REST,
  Routes,
  SlashCommandBuilder,
} from "discord.js";

const DISCORD_TOKEN = process.env.DISCORD_TOKEN;
const DISCORD_CLIENT_ID = process.env.DISCORD_CLIENT_ID;
const API_BASE_URL = (process.env.API_BASE_URL || "http://localhost:3000").replace(/\/+$/, "");
const BOT_API_KEY = process.env.BOT_API_KEY || "";
const ADMIN_PASSWORD = process.env.ADMIN_PASSWORD || "";
const PORT = Number(process.env.PORT) || 3000;

const PARTNER_ICON_URL =
  "https://encrypted-tbn0.gstatic.com/images?q=tbn:ANd9GcR0hYuyxdAgrKOlEeGtlGDAqvmeYqyzLYr57DWV6uoljg&s=10";

if (!DISCORD_TOKEN || !DISCORD_CLIENT_ID) {
  console.error("Missing DISCORD_TOKEN or DISCORD_CLIENT_ID in environment variables.");
  process.exit(1);
}

// Lightweight HTTP server so Render Web Service /health checks stay healthy
const healthServer = http.createServer((req, res) => {
  if (req.url === "/health" || req.url === "/") {
    res.writeHead(200, { "Content-Type": "application/json; charset=utf-8" });
    return res.end(JSON.stringify({ status: "ok", bot: "online" }));
  }
  res.writeHead(404, { "Content-Type": "application/json; charset=utf-8" });
  res.end(JSON.stringify({ error: "Not found" }));
});

healthServer.listen(PORT, "0.0.0.0", () => {
  console.log(`Health endpoint listening on 0.0.0.0:${PORT}`);
});

const commands = [
  new SlashCommandBuilder()
    .setName("verify-server")
    .setDescription("Check if a Discord Server ID or invite link is verified on the TrustedMM hub")
    .addStringOption((opt) =>
      opt
        .setName("query")
        .setDescription("Server ID (e.g. 829600493398786078) or invite link (e.g. https://discord.gg/ksf)")
        .setRequired(true)
    ),

  new SlashCommandBuilder()
    .setName("post-mm")
    .setDescription("Sync or publish a verified partner/middleman server to the website")
    .addStringOption((opt) =>
      opt.setName("name").setDescription("Server name").setRequired(true)
    )
    .addStringOption((opt) =>
      opt.setName("server_id").setDescription("Discord Server ID").setRequired(true)
    )
    .addStringOption((opt) =>
      opt.setName("invite_link").setDescription("Official invite URL (https://...)").setRequired(true)
    )
    .addStringOption((opt) =>
      opt.setName("description").setDescription("Short server description").setRequired(true)
    )
    .addStringOption((opt) =>
      opt.setName("badge").setDescription("Badge label (default: Partner Discord Official)").setRequired(false)
    )
    .addIntegerOption((opt) =>
      opt.setName("vouches").setDescription("Vouch or report count").setMinValue(0).setRequired(false)
    )
    .addStringOption((opt) =>
      opt.setName("tags").setDescription("Comma-separated tags").setRequired(false)
    ),
].map((cmd) => cmd.toJSON());

const rest = new REST({ version: "10" }).setToken(DISCORD_TOKEN);

async function registerSlashCommands() {
  try {
    console.log("Registering global slash commands...");
    await rest.put(Routes.applicationCommands(DISCORD_CLIENT_ID), { body: commands });
    console.log("Slash commands registered.");
  } catch (err) {
    console.error("Failed to register slash commands:", err);
  }
}

const client = new Client({
  intents: [GatewayIntentBits.Guilds],
});

client.once(Events.ClientReady, async (readyClient) => {
  console.log(`Discord bot logged in as ${readyClient.user.tag}`);
  await registerSlashCommands();
});

client.on(Events.InteractionCreate, async (interaction) => {
  if (!interaction.isChatInputCommand()) return;

  if (interaction.commandName === "verify-server") {
    const query = interaction.options.getString("query", true).trim();
    await interaction.deferReply();

    try {
      const res = await fetch(
        `${API_BASE_URL}/api/bot/verify-server?q=${encodeURIComponent(query)}`
      );
      const data = await res.json();

      if (!data.verified || !data.server) {
        const warnEmbed = new EmbedBuilder()
          .setColor(0xef4444)
          .setTitle("Unverified Server Warning")
          .setDescription(
            `\`${query}\` was **not found** in the verified Partner / Middleman directory. Always double-check before trading.`
          )
          .setTimestamp();

        return interaction.editReply({ embeds: [warnEmbed] });
      }

      const s = data.server;
      const okEmbed = new EmbedBuilder()
        .setColor(0x10b981)
        .setAuthor({
          name: s.badge || "Partner Discord Official",
          iconURL: PARTNER_ICON_URL,
        })
        .setTitle(s.name)
        .setDescription(s.description)
        .setThumbnail(s.profileImage || PARTNER_ICON_URL)
        .addFields(
          { name: "Server ID", value: `\`${s.serverId}\``, inline: true },
          { name: "Vouches / Reports", value: `${Number(s.vouches || 0).toLocaleString()}`, inline: true },
          { name: "Invite Link", value: s.inviteLink, inline: false }
        )
        .setFooter({ text: "TrustedMM Verification System" })
        .setTimestamp();

      if (s.bannerImage && s.bannerImage.startsWith("http")) {
        okEmbed.setImage(s.bannerImage);
      }

      return interaction.editReply({ embeds: [okEmbed] });
    } catch (err) {
      return interaction.editReply(`Failed to reach API (${API_BASE_URL}): ${err.message}`);
    }
  }

  if (interaction.commandName === "post-mm") {
    await interaction.deferReply();

    const payload = {
      name: interaction.options.getString("name", true),
      serverId: interaction.options.getString("server_id", true),
      inviteLink: interaction.options.getString("invite_link", true),
      description: interaction.options.getString("description", true),
      badge: interaction.options.getString("badge") || "Partner Discord Official",
      vouches: interaction.options.getInteger("vouches") ?? 0,
      tags: interaction.options.getString("tags") || "Partner Discord Official, Middleman",
      featured: true,
    };

    const headers = {
      "Content-Type": "application/json",
    };
    if (BOT_API_KEY) headers["x-bot-key"] = BOT_API_KEY;
    if (ADMIN_PASSWORD) headers["x-admin-password"] = ADMIN_PASSWORD;

    try {
      const res = await fetch(`${API_BASE_URL}/api/bot/post-mm`, {
        method: "POST",
        headers,
        body: JSON.stringify(payload),
      });
      const data = await res.json();

      if (!res.ok) {
        return interaction.editReply(`Sync error: ${data.error || "Unauthorized or bad request."}`);
      }

      const syncEmbed = new EmbedBuilder()
        .setColor(0x38bdf8)
        .setAuthor({
          name: "Partner Discord Official",
          iconURL: PARTNER_ICON_URL,
        })
        .setTitle(`Synced to Directory (${data.action || "saved"})`)
        .setDescription(`**${data.server.name}** is now live on the website.`)
        .addFields(
          { name: "Server ID", value: `\`${data.server.serverId}\``, inline: true },
          { name: "Badge", value: data.server.badge, inline: true },
          { name: "Invite", value: data.server.inviteLink, inline: false }
        )
        .setTimestamp();

      return interaction.editReply({ embeds: [syncEmbed] });
    } catch (err) {
      return interaction.editReply(`Failed to sync with website: ${err.message}`);
    }
  }
});

client.login(DISCORD_TOKEN);
