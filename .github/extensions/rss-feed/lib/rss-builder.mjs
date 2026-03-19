/**
 * Transforms a job JSON object into an RSS 2.0 XML feed.
 */

function escapeXml(str) {
  if (str == null) return "";
  return String(str)
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&apos;");
}

function toRfc822(dateStr) {
  const d = new Date(dateStr);
  if (isNaN(d.getTime())) return "";
  return d.toUTCString();
}

/**
 * Build an RSS 2.0 XML string from a job object.
 *
 * @param {object} job         - Job object from the job-engine API.
 * @param {number} enginePort  - Port the job-engine is running on.
 * @returns {string} Valid RSS 2.0 XML.
 */
export function buildRssFeed(job, enginePort) {
  const jobUrl = `http://127.0.0.1:${enginePort}/jobs/${job.id}`;
  const channelTitle = `Job ${escapeXml(job.id)} — Status Feed`;
  const channelDesc = job.input
    ? `Status updates for job: ${escapeXml(job.input)}`
    : `Status updates for job ${escapeXml(job.id)}`;

  const items = (job.statusItems || [])
    .map((si) => {
      const pubDate = si.timestamp ? `<pubDate>${escapeXml(toRfc822(si.timestamp))}</pubDate>` : "";
      return [
        "    <item>",
        `      <title>${escapeXml(si.title)}</title>`,
        `      <description>${escapeXml(si.description)}</description>`,
        `      <link>${escapeXml(jobUrl)}</link>`,
        pubDate ? `      ${pubDate}` : null,
        `      <guid isPermaLink="false">${escapeXml(job.id)}-${escapeXml(si.timestamp)}</guid>`,
        "    </item>",
      ]
        .filter(Boolean)
        .join("\n");
    })
    .join("\n");

  const lastBuildDate =
    job.updatedAt || job.createdAt
      ? `\n    <lastBuildDate>${escapeXml(toRfc822(job.updatedAt || job.createdAt))}</lastBuildDate>`
      : "";

  return [
    '<?xml version="1.0" encoding="UTF-8"?>',
    '<rss version="2.0">',
    "  <channel>",
    `    <title>${channelTitle}</title>`,
    `    <link>${escapeXml(jobUrl)}</link>`,
    `    <description>${channelDesc}</description>`,
    "    <language>en-us</language>",
    lastBuildDate ? `    ${lastBuildDate.trim()}` : null,
    items,
    "  </channel>",
    "</rss>",
    "",
  ]
    .filter((line) => line != null)
    .join("\n");
}
