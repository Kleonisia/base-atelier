"use strict";

const inlineTags = new Set(["b", "strong", "i", "em", "s", "strike", "del", "u", "ins", "mark",
  "small", "span", "sub", "sup", "code", "kbd", "abbr"]);
const textBlocks = new Set(["p", "div", "blockquote"]);
const suppressedTags = new Set(["script", "style", "iframe", "object", "svg", "math", "template"]);
const entities = { amp: "&", lt: "<", gt: ">", quot: '"', apos: "'", nbsp: "\u00a0" };

function decodeEntities(text) {
  return text.replace(/&(#x[0-9a-f]+|#\d+|amp|lt|gt|quot|apos|nbsp);/gi, (entity, key) => {
    if (key[0] !== "#") return entities[key.toLowerCase()] ?? entity;
    const point = key[1].toLowerCase() === "x" ? parseInt(key.slice(2), 16) : Number(key.slice(1));
    return point > 0 && point <= 0x10ffff && (point < 0xd800 || point > 0xdfff)
      ? String.fromCodePoint(point) : "\uFFFD";
  });
}

function webURL(value) {
  try {
    const url = new URL(decodeEntities(value).trim());
    return url.protocol === "https:" || url.protocol === "http:" ? url.href : undefined;
  } catch {
    return undefined;
  }
}

function webAddress(parent, address, label) {
  const text = label && label !== address ? label + " (" + address + ")" : address;
  parent.createEl("span", { cls: "atelier-preview-web-address", text });
}

function wikiLink(parent, value, label, openWiki) {
  const destination = value.trim();
  if (!destination || /^(?:[a-z][a-z\d+.-]*:|[\\/]{2})/i.test(destination)) {
    parent.append(label);
    return;
  }
  const link = parent.createEl("span", {
    cls: "atelier-preview-wiki-link", text: label,
    attr: { role: "link", tabindex: "0", title: destination }
  });
  const follow = event => {
    event.preventDefault();
    openWiki(destination, event);
  };
  link.addEventListener("click", follow);
  link.addEventListener("keydown", event => {
    if (event.key === "Enter" && !event.repeat) follow(event);
  });
}

function htmlToken(token, state) {
  const match = /^<(\/?)([a-z][a-z\d-]*)([\s\S]*)>$/i.exec(token);
  if (!match) return;
  const [, closing, rawTag, attrs] = match;
  const tag = rawTag.toLowerCase();
  if (state.suppressed) {
    if (closing && tag === state.suppressed) state.suppressed = "";
    return;
  }
  if (suppressedTags.has(tag)) {
    if (!closing && !attrs.endsWith("/")) state.suppressed = tag;
    return;
  }
  const { stack } = state;
  const parent = stack.at(-1).el;
  if (tag === "br" && !closing) {
    parent.createEl("br");
  } else if (textBlocks.has(tag)) {
    if (parent.childNodes.length && parent.lastChild?.nodeName !== "BR") parent.createEl("br");
  } else if (closing) {
    const index = stack.map(item => item.tag).lastIndexOf(tag);
    if (index > 0) {
      const { el, address } = stack[index];
      if (address && el.textContent.trim() !== address) el.append(" (" + address + ")");
      stack.length = index;
    }
  } else if (inlineTags.has(tag) || tag === "a") {
    if (attrs.endsWith("/")) return;
    if (tag === "a") {
      const href = /(?:^|\s)href\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s"'=<>]+))/i.exec(attrs);
      const rawAddress = href && (href[1] ?? href[2] ?? href[3]);
      const address = rawAddress && webURL(rawAddress) ? decodeEntities(rawAddress).trim() : undefined;
      const el = parent.createEl("span", { cls: address ? "atelier-preview-web-address" : undefined });
      stack.push({ tag, el, address });
    } else {
      stack.push({ tag, el: parent.createEl(tag) });
    }
  }
}

function renderInline(line, state, openWiki) {
  const tokens = /<!--.*?-->|<https?:\/\/[^\s<>]+>|<\/?[a-z][a-z\d-]*(?:\s+(?:[^<>"']|"[^"]*"|'[^']*')*)?\s*\/?>|`[^`]+`|!?\[\[[^\]]+\]\]|!?\[[^\]]*\]\(<?(?:[^\s()<>]|\([^()]*\))+>?(?:\s+"[^"]*")?\)|https?:\/\/[^\s<>"'`\]]+/gi;
  let cursor = 0;
  for (const match of line.matchAll(tokens)) {
    const token = match[0];
    const { stack } = state;
    const parent = stack.at(-1).el;
    if (!state.suppressed) parent.append(decodeEntities(line.slice(cursor, match.index)));
    cursor = match.index + token.length;

    if (token.startsWith("<")) {
      const explicit = /^<https?:/i.test(token) ? token.slice(1, -1) : undefined;
      if (!explicit) htmlToken(token, state);
      else if (!state.suppressed) {
        const url = webURL(explicit);
        if (url && !stack.some(item => item.tag === "a" || item.tag === "code")) webAddress(parent, explicit);
        else parent.append(explicit);
      }
      continue;
    }
    if (state.suppressed) continue;
    if (token.startsWith("`")) {
      parent.createEl("code", { text: token.slice(1, -1) });
      continue;
    }

    const insideLink = stack.some(item => item.tag === "a" || item.tag === "code");
    const wiki = /^(!?)\[\[([^|\]]+)(?:\|([^\]]+))?\]\]$/.exec(token);
    if (wiki) {
      const [, embed, target, alias] = wiki;
      const label = decodeEntities((alias && !/^\d+(?:x\d+)?$/i.test(alias) ? alias : target).trim());
      if (embed || insideLink) parent.append(label);
      else wikiLink(parent, target, label, openWiki);
      continue;
    }

    const markdown = /^(!?)\[([^\]]*)\]\(<?([^\s<>]+?)>?(?:\s+"[^"]*")?\)$/.exec(token);
    if (markdown) {
      const [, image, title, destination] = markdown;
      const label = decodeEntities(title) || (image ? "Изображение" : destination);
      const url = !image && !insideLink ? webURL(destination) : undefined;
      if (url) webAddress(parent, decodeEntities(destination), label);
      else parent.append(label);
      continue;
    }

    if (insideLink) {
      parent.append(token);
      continue;
    }
    let link = token.replace(/[.,!?;:]+$/, "");
    const excessClosers = (link.match(/\)/g)?.length ?? 0) - (link.match(/\(/g)?.length ?? 0);
    for (let i = 0; i < excessClosers && link.endsWith(")"); i++) link = link.slice(0, -1);
    const href = webURL(link);
    if (href) {
      webAddress(parent, link);
      parent.append(token.slice(link.length));
    } else parent.append(token);
  }
  if (!state.suppressed) state.stack.at(-1).el.append(decodeEntities(line.slice(cursor)));
}

function renderPreview(parent, lines, openWiki) {
  const state = { stack: [{ tag: "", el: parent }], suppressed: "" };
  for (const [index, { text, literal }] of lines.entries()) {
    if (index && !state.suppressed) state.stack.at(-1).el.append("\n");
    if (literal) {
      if (!state.suppressed) state.stack.at(-1).el.append(text);
    } else renderInline(text, state, openWiki);
  }
}

module.exports = { renderPreview };
