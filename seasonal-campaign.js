(() => {
  const campaign = document.querySelector("[data-seasonal-campaign]");
  if (!campaign) return;

  // Use Sri Lanka's calendar date so the message changes consistently for local shoppers.
  const parts = new Intl.DateTimeFormat("en-CA", {
    timeZone: "Asia/Colombo",
    year: "numeric",
    month: "2-digit",
    day: "2-digit"
  }).formatToParts(new Date());
  const date = Object.fromEntries(parts.map(({ type, value }) => [type, value]));
  const key = Number(`${date.month}${date.day}`);

  const messages = key >= 1223 && key <= 1225
    ? {
        kicker: "A LITTLE CHRISTMAS MAGIC",
        message: "Make this Christmas feel a little more beautiful.",
        submessage: "Thoughtful beauty gifts and everyday favourites, carefully curated."
      }
    : (key >= 1226 || key <= 103)
      ? {
          kicker: "WELCOME, NEW YEAR",
          message: "A fresh year. A fresh start for your beauty routine.",
          submessage: "Discover skincare, makeup and self-care favourites for the year ahead."
        }
      : {
          kicker: "THE COSMETIC HOUSE EDIT",
          message: "Discover your next beauty favourite.",
          submessage: "Thoughtfully selected skincare, makeup and everyday essentials."
        };

  campaign.querySelector("[data-seasonal-kicker]").textContent = messages.kicker;
  campaign.querySelector("[data-seasonal-message]").textContent = messages.message;
  campaign.querySelector("[data-seasonal-submessage]").textContent = messages.submessage;
})();
