(() => {
  const grid = document.querySelector("[data-featured-grid]");
  const catalogue = Array.isArray(window.COSMETIC_HOUSE_CATALOG) ? window.COSMETIC_HOUSE_CATALOG : [];
  if (!grid) return;

  const featured = catalogue
    .filter((product) => product && product.category === "Best Moving" && product.slug && product.image && Number(product.price) > 0)
    .slice(0, 4);

  if (!featured.length) {
    grid.innerHTML = '<p class="beauty-featured-empty">Explore the full collection to discover available products.</p>';
    return;
  }

  const formatPrice = (value) => `Rs. ${Number(value).toLocaleString("en-LK")}`;

  grid.replaceChildren(...featured.map((product, index) => {
    const card = document.createElement("article");
    card.className = "beauty-featured-card";
    card.style.setProperty("--featured-index", String(index));

    const link = document.createElement("a");
    link.className = "beauty-featured-image";
    link.href = `products/${encodeURIComponent(String(product.slug).replace(/[^a-z0-9-]/gi, ""))}.html`;
    link.setAttribute("aria-label", `View ${product.name}`);

    const image = document.createElement("img");
    image.src = product.image;
    image.alt = product.name;
    image.loading = "lazy";
    image.decoding = "async";
    image.width = 520;
    image.height = 620;
    link.append(image);

    const meta = document.createElement("div");
    meta.className = "beauty-featured-meta";

    const brand = document.createElement("span");
    brand.className = "beauty-featured-brand";
    brand.textContent = product.brand || "Beauty";

    const name = document.createElement("h3");
    const titleLink = document.createElement("a");
    titleLink.href = link.href;
    titleLink.textContent = product.name;
    name.append(titleLink);

    const price = document.createElement("strong");
    price.className = "beauty-featured-price";
    price.textContent = formatPrice(product.price);

    const action = document.createElement("a");
    action.className = "beauty-featured-action";
    action.href = link.href;
    action.textContent = "View product ↗";

    meta.append(brand, name, price, action);
    card.append(link, meta);
    return card;
  }));
})();
