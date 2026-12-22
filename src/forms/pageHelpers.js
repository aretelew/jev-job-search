// Runs inside the page through the fill runner (src/browser/formRunner.ts).
// Installs window.__awj: small read-only helpers plus the few writes the
// runner cannot do with real input events. Nothing here is page-supplied code.
(() => {
  // A form drawn inside web components (SmartRecruiters) lives in their shadow roots. A selector reaches into one
  // with " >>> ": each part after the first is looked for in the shadow root of the element the part before it
  // found, as dumpFields.js wrote it. A selector without it is plain CSS.
  const q = (s) => { let el = null; let root = document; for (const part of s.split(" >>> ")) { if (!root) return null; el = root.querySelector(part); root = el && el.shadowRoot; } return el; };
  // Every element that matches, in the page and in every open shadow root in it, in page order.
  const deepAll = (sel, from = document) => { const out = []; const walk = (r) => { for (const el of r.querySelectorAll("*")) { if (el.matches(sel)) out.push(el); if (el.shadowRoot) walk(el.shadowRoot); } }; walk(from); return out; };
  const inShadow = (el) => el.getRootNode() instanceof ShadowRoot;
  // An id names an element in its own shadow root, or in one of the roots around it.
  const byId = (el, id) => { for (let r = el.getRootNode(); r; r = r instanceof ShadowRoot ? r.host.getRootNode() : null) { const n = r.getElementById(id); if (n) return n; } return null; };
  // Whether a holds b as the page draws it: counting what sits in the shadow roots inside a, and an element the page
  // slots into a component, which is drawn inside the slot it goes to (a SmartRecruiters option's place name).
  const holds = (a, b) => { for (let n = b; n; n = n.assignedSlot || (n.parentNode instanceof ShadowRoot ? n.parentNode.host : n.parentNode)) if (n === a) return true; return false; };
  // The element that has the keyboard, inside whatever shadow roots it sits in.
  const active = () => { let a = document.activeElement; while (a && a.shadowRoot && a.shadowRoot.activeElement) a = a.shadowRoot.activeElement; return a; };
  // The element drawn at a point, inside whatever shadow roots it sits in.
  const at = (x, y) => { let e = document.elementFromPoint(x, y); while (e && e.shadowRoot) { const inner = e.shadowRoot.elementFromPoint(x, y); if (!inner || inner === e) break; e = inner; } return e; };
  // The options of one question that a radio or checkbox is one of, found as dumpFields.js found them: by name, or for
  // a form that leaves the name off (Gem), the nameless options of the same kind in the nearest box holding more than one control.
  const optionGroup = (el) => {
    if (el.name) return [...el.getRootNode().querySelectorAll(`input[type=${el.type}][name="${attr(el.name)}"]`)];
    for (let cur = el.parentElement, depth = 0; cur && cur !== document.body && depth < 6; cur = cur.parentElement, depth++) {
      const controls = [...cur.querySelectorAll("input:not([type=hidden]), select, textarea")];
      if (controls.length > 1) return controls.every((c) => c.type === el.type && !c.name) ? controls : [el];
    }
    return [el];
  };
  // An attribute value inside a quoted CSS selector: backslashes and quotes escaped.
  const attr = (v) => v.replace(/\\/g, "\\\\").replace(/"/g, '\\"');
  const plainText = (el) => (el.innerText || el.textContent || "").replace(/SVGs? not supported by this browser\.?/gi, "").replace(/\s+/g, " ").trim();
  // The words of an element. An icon's fallback text ("SVGs not supported by this browser.") is not one of them.
  // A part of a web component shows the words the page slots into it (a button's "Next", an option's place name),
  // which are not its own text: they are read from its slots.
  // The words of a node where the page draws them, as dumpFields.js reads them: a slot shows what is slotted into it, and
  // an element with a shadow root of its own shows that root, its children only where its slots place them.
  const drawnText = (n) => {
    if (n.nodeType === 3) return n.textContent;
    if (n.nodeType !== 1 || /^(STYLE|SCRIPT|TEMPLATE)$/.test(n.tagName)) return "";
    if (n.tagName === "SLOT") { const got = n.assignedNodes({ flatten: true }); return (got.length ? got : [...n.childNodes]).map(drawnText).join(" "); }
    if (getComputedStyle(n).display === "none") return "";
    return [...(n.shadowRoot || n).childNodes].map(drawnText).join(" ");
  };
  const text = (el) => {
    if (!el) return "";
    if (/^(INPUT|SELECT|TEXTAREA)$/.test(el.tagName) || !(inShadow(el) || el.shadowRoot)) return plainText(el);
    return drawnText(el).replace(/SVGs? not supported by this browser\.?/gi, "").replace(/\s+/g, " ").trim();
  };
  const visible = (el) => {
    if (!el || !el.isConnected) return false;
    const r = el.getBoundingClientRect();
    const st = getComputedStyle(el);
    return r.width > 0 && r.height > 0 && st.visibility !== "hidden" && st.display !== "none";
  };
  const center = (el) => {
    // Instant: a page with smooth scrolling would otherwise report the position before the scroll.
    el.scrollIntoView({ block: "center", inline: "center", behavior: "instant" });
    const r = el.getBoundingClientRect();
    return { x: r.left + r.width / 2, y: r.top + r.height / 2, ok: r.width > 0 && r.height > 0 };
  };
  // A PrimeVue list (Disney's Phenom forms) keeps its input clipped to nothing: the box it draws is the control.
  const PRIME_LIST = '[data-pc-name="multiselect"], [data-pc-name="select"], [data-pc-name="dropdown"]';
  const primeOf = (el) => (el.closest('[data-p-hidden-accessible="true"]') && el.closest(PRIME_LIST)) || null;
  // A SmartRecruiters list of several choices draws each one as a tag, in the shadow root of the tag list its search box is slotted into.
  const tagsAround = (el) => { const list = el.closest("spl-tags-list"); return list && list.shadowRoot ? [...list.shadowRoot.querySelectorAll("spl-tag")].map((t) => (t.getAttribute("label") || text(t)).trim()).filter(Boolean) : []; };
  // Only a dropdown's own frame counts: a looser match would land clicks on some unrelated wrapper.
  const control = (el) => {
    if (el.getAttribute("role") !== "combobox") return el;
    const frame = el.closest('[class*="select__control"], [class$="-control"]') || primeOf(el);
    if (frame) return frame;
    // A search box that is only drawn while its list is open: the closed dropdown around it is what gets clicked.
    const r = el.getBoundingClientRect();
    return (r.width === 0 || r.height === 0) && el.closest('[data-testid="select-controller"]') ? el.closest('[data-testid="select-controller"]') : el;
  };
  // The list a picker opens: named by aria-controls or aria-owns, or by the menu id a button carries (BambooHR).
  const listRootOf = (el) => {
    const listId = el.getAttribute("aria-controls") || el.getAttribute("aria-owns") || el.getAttribute("data-menu-id");
    return listId ? byId(el, listId) : null;
  };
  // Workday's search-and-pick box: a search input, the list of what is picked, and a list drawn elsewhere on the page.
  const PROMPT = '[data-automation-id="multiSelectContainer"]';
  const outermost = (rows) => rows.filter((r) => !rows.some((o) => o !== r && o.contains(r)));
  const pickedIn = (prompt) => outermost([...prompt.querySelectorAll('[data-automation-id="selectedItemList"] [role=option], [data-automation-id="selectedItem"]')]).map(text).filter(Boolean).join(", ");
  const optionEls = (sel) => {
    const el = q(sel);
    if (!el) return [];
    const prompt = el.closest(PROMPT);
    // Its open list is drawn apart from the box. What is already picked, in this box or another, is not on offer.
    if (prompt) return [...document.querySelectorAll('[data-automation-id="activeListContainer"] [role=option]')].filter((o) => visible(o) && !o.closest(PROMPT));
    let root = listRootOf(el);
    if (!root) {
      const wrap = el.closest('[class*="container"], [class*="select"], [class*="field"], [class*="question"]');
      root = wrap ? wrap.querySelector('[role=listbox], [class*="menu"]') : null;
    }
    if (!root) {
      // A plain input with a suggestion list beside it: its rows are the options.
      const box = el.parentElement && el.parentElement.querySelector('[class*="dropdown-results" i], [class*="autocomplete" i] ul, [class*="typeahead" i] ul, [class*="suggestions" i]');
      if (box) return [...box.children].filter(visible);
    }
    if (!root) {
      // A list the page draws from a <datalist> beside the input.
      const list = el.parentElement && el.parentElement.querySelector("datalist, [role=listbox]");
      if (list) return [...list.querySelectorAll("option, [role=option]")].filter(visible);
    }
    if (!root && el.getAttribute("aria-expanded") !== "true") return [];
    // The rows of a web component's list draw their option in a shadow root of their own (SmartRecruiters).
    const all = root ? deepAll(root.tagName === "DATALIST" ? "option, [role=option]" : "[role=option], [role=menuitem]", root) : (inShadow(el) ? deepAll("[role=option]") : [...document.querySelectorAll("[role=option]")]).filter((o) => !o.closest(".iti") && !o.closest(PROMPT));
    return all.filter(visible);
  };
  // Dropdown components keep their option list and their select handler on their own props.
  // Reading them is instant and needs no clicking. Two shapes are known:
  //   "select": react-select (Greenhouse). options + selectOption, and loadOptions when the list is lazy.
  //   "search": a search box with results (Ashby schools and locations). onSearch + results + onSelect.
  // For anything else these return null and the runner opens the dropdown with real clicks.
  const adapter = (el) => {
    const key = el && Object.keys(el).find((k) => k.startsWith("__reactFiber$"));
    let f = key ? el[key] : null;
    if (!f) return null;
    // The node may hold the previous render's fiber; the live tree is the one its root points at.
    let top = f;
    while (top.return) top = top.return;
    if (top.stateNode && top.stateNode.current && top.stateNode.current !== top && f.alternate) f = f.alternate;
    for (let i = 0; f && i < 12; i++, f = f.return) {
      const p = f.memoizedProps;
      if (!p) continue;
      if (typeof p.selectOption === "function" && Array.isArray(p.options)) return { shape: "select", p };
      if (typeof p.onSelect === "function" && typeof p.onSearch === "function") return { shape: "search", p };
    }
    return null;
  };
  const loaded = {};
  const flat = (options) => options.flatMap((o) => (o && Array.isArray(o.options) ? o.options : [o]));
  const labelOf = (a, o) => {
    const get = a.shape === "select" && a.p.selectProps && a.p.selectProps.getOptionLabel;
    const l = typeof get === "function" ? get(o) : o.label;
    return String(typeof l === "string" || typeof l === "number" ? l : o.label ?? o.name ?? o.placeName ?? o.title ?? o.value ?? "").replace(/\s+/g, " ").trim();
  };
  // The words of the page. Text a web component draws inside its shadow root (a label, a confirmation) is not in
  // the page's own text, so each open shadow root's words follow it. Only what is drawn: a part that is not drawn
  // (a style sheet, a closed menu) would give all its text, seen or not.
  const pageWords = () => {
    if (!document.body) return "";
    const drawn = (c) => !/^(STYLE|SCRIPT|TEMPLATE|SLOT)$/.test(c.tagName) && c.getClientRects().length > 0;
    const roots = deepAll("*").filter((e) => e.shadowRoot).map((e) => e.shadowRoot);
    return [document.body.innerText, ...roots.map((r) => [...r.children].filter(drawn).map((c) => c.innerText || "").join(" ").trim()).filter(Boolean)].join("\n");
  };
  const optionsOf = (a) => (a.shape === "select" ? flat(a.p.options) : a.p.results || []);
  window.__awj = {
    /** Option labels straight from the component, or null when the control is not one of the known shapes. */
    reactOptions(sel) {
      const a = adapter(q(sel));
      return a ? optionsOf(a).map((o) => labelOf(a, o)) : null;
    },
    /** True for a react-select that takes several choices. */
    reactMulti(sel) {
      const a = adapter(q(sel));
      return !!(a && a.shape === "select" && a.p.selectProps && a.p.selectProps.isMulti);
    },
    /** Starts a search in a search-as-you-type dropdown without touching the keyboard. */
    reactSearch(sel, typed) {
      const a = adapter(q(sel));
      if (!a) return false;
      if (a.shape === "search") {
        a.p.onSearch(typed);
        return true;
      }
      const onInput = a.p.selectProps && a.p.selectProps.onInputChange;
      if (typeof onInput !== "function") return false;
      onInput(typed, { action: "input-change", prevInputValue: "" });
      if (!typed && typeof a.p.selectProps.onMenuClose === "function") a.p.selectProps.onMenuClose();
      return true;
    },
    /** Opens or closes a react-select's menu through its own handlers, which is what makes a lazy list load. */
    reactMenu(sel, open) {
      const a = adapter(q(sel));
      const fn = a && a.shape === "select" && a.p.selectProps && (open ? a.p.selectProps.onMenuOpen : a.p.selectProps.onMenuClose);
      if (typeof fn !== "function") return false;
      fn();
      return true;
    },
    /**
     * Asks a paginated or lazy select for its options through its own loader, with a search text.
     * Returns the labels, or null when the control has no loader. The option objects are kept for reactSelect.
     */
    async reactLoad(sel, search) {
      const a = adapter(q(sel));
      const load = a && a.shape === "select" && a.p.selectProps && a.p.selectProps.loadOptions;
      if (typeof load !== "function") return null;
      const res = await load(search, [], a.p.selectProps.additional);
      const options = flat(Array.isArray(res) ? res : (res && res.options) || []);
      loaded[sel] = options;
      return options.map((o) => labelOf(a, o));
    },
    reactSelect(sel, label) {
      const a = adapter(q(sel));
      if (!a) return false;
      const o = optionsOf(a).find((x) => labelOf(a, x) === label) || (loaded[sel] || []).find((x) => labelOf(a, x) === label);
      if (!o) return false;
      if (a.shape === "search") {
        a.p.onSelect(o);
        return true;
      }
      a.p.selectOption(o);
      if (a.p.selectProps && typeof a.p.selectProps.onMenuClose === "function") a.p.selectProps.onMenuClose();
      return true;
    },
    /** Centre of the control to click, after scrolling it into view. */
    point(sel) {
      const el = q(sel);
      return el && visible(control(el)) ? center(control(el)) : { x: 0, y: 0, ok: false };
    },
    /**
     * "on" for a control that can take a value, "off" for one the form has hidden or disabled
     * (usually because of another answer), "missing" when the selector no longer finds anything.
     */
    state(sel) {
      const el = q(sel);
      if (!el) return "missing";
      // A box drawn by its label counts as there when the label is.
      const label = (el.type === "radio" || el.type === "checkbox") && (el.closest("label") || (el.id && el.getRootNode().querySelector(`label[for="${CSS.escape(el.id)}"]`)) || el.closest("[role=checkbox]"));
      // A select drawn by select2 counts as there when the box beside it is.
      const select2 = el.tagName === "SELECT" && /select2-hidden/.test(el.className) && el.nextElementSibling;
      return !el.disabled && (el.type === "file" || visible(el) || visible(control(el)) || (label && visible(label)) || (select2 && visible(select2))) ? "on" : "off";
    },
    /** True when keyboard input would land in this control right now. */
    hasFocus(sel) {
      const el = q(sel);
      if (!el) return false;
      // A menu that opened with its own search box took the keyboard on purpose: typing goes to the list.
      const list = listRootOf(el);
      const a = active();
      return a === el || holds(el, a) || (!!list && holds(list, a));
    },
    /** Puts the keyboard in a text box. False for anything that is not one, or that would not take it. */
    focus(sel) {
      const el = q(sel);
      if (!el || (el.tagName !== "INPUT" && el.tagName !== "TEXTAREA")) return false;
      el.focus();
      return active() === el;
    },
    selectAll() {
      const a = active();
      if (a && typeof a.select === "function") a.select();
    },
    /** How many characters of search text the box holds while it has the keyboard. Only the count; never a password or code box. */
    searchLength(sel) {
      const a = active();
      if (!a || a.tagName !== "INPUT" || a.type === "password" || a.autocomplete === "one-time-code" || !this.hasFocus(sel)) return 0;
      return a.value.length;
    },
    options(sel) {
      return optionEls(sel).map(text);
    },
    /** Why a control that is in the page cannot be seen, and any dialog lying over the page, for the trace. No value is read. */
    whyHidden(sel) {
      const el = q(sel);
      const line = (n) => [n.tagName.toLowerCase(), n.getAttribute("role") || "", n.getAttribute("data-automation-id") || "", n.id ? `#${n.id}` : ""].filter(Boolean).join(" ");
      const dialogs = [...document.querySelectorAll('[role=dialog], [role=alertdialog], [aria-modal="true"], [data-automation-id*="popup" i]')].filter(visible).slice(0, 2).map((n) => `${line(n)}: "${text(n).slice(0, 160)}"`);
      let why = "not in the page";
      if (el) {
        why = "seen";
        for (let n = el; n && n !== document.documentElement; n = n.parentElement) {
          const st = getComputedStyle(n);
          const r = n.getBoundingClientRect();
          // A box that only groups its children (display: contents) has no size of its own and hides nothing.
          if (st.display === "none" || st.visibility === "hidden" || (st.display !== "contents" && (r.width === 0 || r.height === 0))) why = `hidden at ${line(n)} (display ${st.display}, visibility ${st.visibility}, ${Math.round(r.width)}x${Math.round(r.height)})`;
        }
      }
      return `${why}${dialogs.length ? `; over the page: ${dialogs.join(" | ")}` : ""}; url ${location.pathname.slice(-60)}`;
    },
    /**
     * Presses one option of an open Workday list from script, on the option itself. A real click goes
     * to a point, and Workday's long lists move under the pointer between the press and the release,
     * so the row beside the wanted one is taken. False when this is not such a list: the runner then
     * clicks as it does everywhere else. What the list shows afterwards is read back either way.
     */
    pressOption(sel, label) {
      if (!document.querySelector('[data-automation-id="applyFlowPage"]')) return false;
      const row = optionEls(sel).find((x) => text(x) === label);
      // A plain list row, or the row of a search-and-pick list, whose own choice sits inside it.
      const inPrompt = !!row && !!row.closest('[data-automation-id="activeListContainer"]');
      if (!row || (row.tagName !== "LI" && !inPrompt)) return false;
      const o = inPrompt ? row.querySelector('[data-automation-id="promptLeafNode"]') || row : row;
      o.scrollIntoView({ block: "nearest", behavior: "instant" });
      const r = o.getBoundingClientRect();
      const at = { bubbles: true, cancelable: true, view: window, clientX: r.left + r.width / 2, clientY: r.top + r.height / 2, button: 0 };
      o.dispatchEvent(new MouseEvent("mousedown", at));
      o.dispatchEvent(new MouseEvent("mouseup", at));
      o.click();
      return true;
    },
    /** Moves an open list one screen further down, for a list that only draws the rows in view. False when it is at its end, or does not scroll. */
    scrollOptions(sel) {
      const last = optionEls(sel).pop();
      for (let n = last ? last.parentElement : null; n && n !== document.body; n = n.parentElement) {
        if (n.scrollHeight > n.clientHeight + 4) {
          const before = n.scrollTop;
          n.scrollTop = before + Math.max(40, Math.floor(n.clientHeight * 0.8));
          return n.scrollTop > before;
        }
      }
      return false;
    },
    /**
     * Where the delete button of a second copy of an attached file is, on a form that keeps every
     * upload it was given (Workday keeps them across visits). Not ok when the file is there once.
     */
    extraCopy(name) {
      const items = [...document.querySelectorAll('[data-automation-id="file-upload-item"]')].filter((i) => visible(i) && text(i).includes(name));
      const button = items.length > 1 ? items[items.length - 1].querySelector('[data-automation-id="delete-file"], button[aria-label*="delete" i], button[aria-label*="remove" i]') : null;
      return button && visible(button) ? center(button) : { x: 0, y: 0, ok: false };
    },
    /**
     * Where to click to take off one picked item of a search-and-pick box that is none of the wanted ones:
     * a whole list typed in as one item on an earlier visit, say. Not ok when every picked item is wanted.
     */
    stalePill(sel, wanted, ending) {
      const el = q(sel);
      const prompt = el && el.closest(PROMPT);
      if (!prompt) return { x: 0, y: 0, ok: false };
      const names = wanted.map((w) => w.toLowerCase().trim()).filter(Boolean);
      // `ending` is sameItem's rule (dropdowns.ts), given by the runner: "React.js" is React, "Java.net" is not Java.
      const same = new RegExp(ending);
      const isWanted = (t) => !t.includes(",") && names.some((w) => t === w || (t.startsWith(w) && same.test(t.slice(w.length))));
      const pill = [...prompt.querySelectorAll('[data-automation-id="selectedItem"]')].find((p) => visible(p) && !isWanted(text(p).toLowerCase()));
      const charm = pill ? pill.querySelector('[data-automation-id="DELETE_charm"]') : null;
      return charm && visible(charm) ? center(charm) : { x: 0, y: 0, ok: false };
    },
    /**
     * Sections still closed behind their "Add" button (Workday's Education, Languages, Work Experience):
     * the section's name and where its button is. A section that already holds a box is not closed.
     */
    closedSections() {
      const headingBefore = (el) => {
        for (let n = el; n && n !== document.body; n = n.parentElement) {
          for (let s = n.previousElementSibling; s; s = s.previousElementSibling) {
            const h = s.matches("h1, h2, h3, h4") ? s : s.querySelector("h1, h2, h3, h4");
            if (h) return text(h);
          }
        }
        return "";
      };
      const out = [];
      for (const b of document.querySelectorAll("button")) {
        if (!visible(b) || text(b).toLowerCase() !== "add") continue;
        const group = b.closest('[role="group"], section, fieldset');
        const by = group && group.getAttribute("aria-labelledby");
        const named = by && document.getElementById(by);
        const section = (named ? text(named) : "") || (group && group.querySelector("h2, h3, h4") ? text(group.querySelector("h2, h3, h4")) : "") || headingBefore(b);
        if (!section || (group && group.querySelector("input, select, textarea"))) continue;
        out.push({ section, ...center(b) });
      }
      return out;
    },
    /**
     * The Delete button of each entry already in a section, as Workday draws it: an entry is a group
     * ("Certifications and Licenses 1") inside its section's group ("Certifications and Licenses"),
     * and its own Delete button sits in it, not in a group nested deeper.
     */
    sectionEntries() {
      const nameOf = (g) => {
        const by = g && g.getAttribute("aria-labelledby");
        const named = by && document.getElementById(by);
        return named ? text(named) : "";
      };
      const out = [];
      for (const b of document.querySelectorAll("button")) {
        if (!visible(b) || text(b).toLowerCase() !== "delete") continue;
        const entry = b.closest('[role="group"][aria-labelledby]');
        const section = entry && entry.parentElement ? entry.parentElement.closest('[role="group"][aria-labelledby]') : null;
        const name = nameOf(section);
        const own = nameOf(entry);
        if (!name || !own.startsWith(name + " ") || !/^\d+$/.test(own.slice(name.length + 1))) continue;
        out.push({ section: name, ...center(b) });
      }
      return out;
    },
    /** True for a box that only searches once Enter is pressed (Workday's search-and-pick box). */
    searchesOnEnter(sel) {
      const el = q(sel);
      return !!el && !!el.closest(PROMPT);
    },
    /**
     * The shape of a control and of any list open on the page, for the trace of a value that did
     * not land: tags, roles and the site's own names for its parts. No value of any box is read.
     */
    sketch(sel) {
      const el = q(sel);
      if (!el) return "not on the page";
      const line = (n) => {
        const bits = [n.tagName.toLowerCase()];
        for (const a of ["role", "data-automation-id", "data-uxi-widget-type", "aria-haspopup", "aria-expanded", "aria-controls", "aria-checked", "aria-selected"]) if (n.hasAttribute(a)) bits.push(`${a}=${n.getAttribute(a)}`);
        return bits.join(" ");
      };
      const named = (root, most) => [root, ...root.querySelectorAll("[role], [data-automation-id]")].filter(visible).slice(0, most).map((n) => `${line(n)}${n.matches("[role=option], [data-automation-id^=prompt], [data-automation-id=menuItem]") ? ` "${text(n).slice(0, 40)}"` : ""}`);
      let box = el;
      for (let i = 0; i < 3 && box.parentElement && !box.matches("[data-automation-id^=formField]"); i++) box = box.parentElement;
      const lists = [...document.querySelectorAll('[role=listbox], [data-automation-id="activeListContainer"], [data-automation-widget="wd-popup"], [data-automation-id*="popup" i]')].filter((n) => visible(n) && !box.contains(n));
      return [`control: ${named(box, 20).join(" > ")}`, ...outermost(lists).slice(0, 2).map((l) => `open list: ${named(l, 30).join(" > ")}`)].join(" || ");
    },
    optionPoint(sel, label) {
      const o = optionEls(sel).find((x) => text(x) === label);
      if (!o) return { x: 0, y: 0, ok: false };
      const p = center(o);
      // A list still moving under the pointer would take the click on the row beside this one. The point counts only when this row is what lies under it.
      const under = p.ok ? at(p.x, p.y) : null;
      return { ...p, ok: !!under && (holds(o, under) || holds(under, o)) };
    },
    /**
     * The calendar that belongs to a date box, as the runner needs it to click through: whether it
     * is open, which view it shows, the heading of that view, where its two arrows are, and where
     * each cell is. A picker shows days under a month ("October 2026"), months under a year
     * ("2026"), or years under a decade ("2020 - 2029"). A cell's number is its day, its month
     * (1 to 12) or its year.
     */
    calendar(sel) {
      const closed = { open: false, view: "day", heading: "", prev: { x: 0, y: 0, ok: false }, next: { x: 0, y: 0, ok: false }, days: [] };
      const el = q(sel);
      if (!el) return closed;
      const PICKER = '[class*="date-picker" i], [class*="datepicker" i], [class*="calendar" i], [role=dialog], [role=grid]';
      const item = el.closest("[variant], [class*=form-item i], [class*=field i]") || el.parentElement;
      const MONTHS = ["jan", "feb", "mar", "apr", "may", "jun", "jul", "aug", "sep", "oct", "nov", "dec"];
      const monthOf = (n) => { const m = /^([a-z]{3,9})\.?$/i.exec(text(n)); const i = m ? MONTHS.indexOf(m[1].slice(0, 3).toLowerCase()) : -1; return i >= 0 && (m[1].length === 3 || "january february march april may june july august september october november december".split(" ")[i].startsWith(m[1].toLowerCase())) ? i + 1 : 0; };
      const VIEWS = [
        { view: "day", least: 7, number: (n) => (/^\d{1,2}$/.test(text(n)) ? Number(text(n)) : 0) },
        { view: "month", least: 12, number: monthOf },
        { view: "year", least: 10, number: (n) => (/^(19|20)\d\d$/.test(text(n)) ? Number(text(n)) : 0) },
      ];
      const CELL = 'button, td, span, [role=gridcell], [class*="day" i], [class*="month" i], [class*="year" i]';
      const leaves = (p, v) => [...p.querySelectorAll(CELL)].filter((n) => visible(n) && v.number(n) && !n.querySelector(CELL.replace(/, span/, "")) && ![...n.children].some((c) => v.number(c)));
      // A calendar is whatever holds a week of day numbers, a year of month names or a decade of years. A calendar icon matches the same words and holds none.
      const viewOf = (p) => (p instanceof HTMLElement && visible(p) ? VIEWS.find((v) => leaves(p, v).length >= v.least) : undefined);
      // The pop-up sits in the field itself, or the page draws it at the end of the document.
      const near = item ? [...item.querySelectorAll(PICKER)].filter(viewOf) : [];
      const anywhere = near.length ? near : [...document.querySelectorAll(PICKER)].filter(viewOf);
      const pop = anywhere.find((p) => !anywhere.some((o) => o !== p && o.contains(p)));
      if (!pop) return closed;
      const v = viewOf(pop);
      const cells = leaves(pop, v);
      const OUTSIDE = /not-this-month|outside|other-month|adjacent|prev-month|next-month|disabled|muted/i;
      const days = cells.filter((n) => !OUTSIDE.test(String(n.getAttribute("class") || "")) && n.getAttribute("aria-disabled") !== "true" && n.getAttribute("data-p-disabled") !== "true" && !n.disabled);
      if (!cells.length) return closed;
      const first = cells[0];
      const before = (n) => !!(n.compareDocumentPosition(first) & Node.DOCUMENT_POSITION_FOLLOWING);
      const HEADING = {
        day: /(jan|feb|mar|apr|may|jun|jul|aug|sep|oct|nov|dec)[a-z]*\.?[\s,]+\d{4}|\d{4}[\s,]+(jan|feb|mar|apr|may|jun|jul|aug|sep|oct|nov|dec)/i,
        month: /^(19|20)\d\d$/,
        year: /^(19|20)\d\d\s*[-\u2013\u2014]\s*(19|20)\d\d$/,
      }[v.view];
      const headingEl = [...pop.querySelectorAll("*")].find((n) => n.children.length === 0 && HEADING.test(text(n)) && text(n).length < 30 && before(n));
      // Pickers with a month list and a year box have no single heading: their header's text is read whole.
      const selects = [...pop.querySelectorAll("select")].filter(visible).map((s2) => text(s2.selectedOptions[0]));
      const yearBox = [...pop.querySelectorAll('input[type=number], input[class*="year" i]')].filter(visible).map((i) => i.value);
      const heading = headingEl ? text(headingEl) : [...selects, ...yearBox].join(" ");
      // The arrows are the buttons above the cells that are not cells, nor the heading. By name when they are named, else first and last.
      const arrows = [...pop.querySelectorAll('button, [role=button], a, [class*="nav" i], [class*="arrow" i]')].filter((n) => visible(n) && !v.number(n) && !cells.includes(n) && n !== headingEl && !n.contains(headingEl) && before(n));
      const named = (re) => arrows.find((n) => re.test(`${n.getAttribute("aria-label") || ""} ${n.getAttribute("class") || ""} ${n.title || ""}`));
      const prev = named(/prev|back|earlier|left/i) || arrows[0];
      const next = named(/next|forward|later|right/i) || arrows[arrows.length - 1];
      // The pop-up is brought into view once, and every point is then read without scrolling again:
      // points read at different scroll positions would not belong to the same picture.
      pop.scrollIntoView({ block: "center", inline: "center", behavior: "instant" });
      const at = (n) => {
        if (!n) return { x: 0, y: 0, ok: false };
        const r = n.getBoundingClientRect();
        return { x: r.left + r.width / 2, y: r.top + r.height / 2, ok: r.width > 0 && r.height > 0 && r.top >= 0 && r.bottom <= window.innerHeight };
      };
      return { open: true, view: v.view, heading, prev: at(prev), next: prev === next ? { x: 0, y: 0, ok: false } : at(next), days: days.map((n) => ({ day: v.number(n), ...at(n) })).filter((d) => d.ok) };
    },
    /** Centre of one choice in a button group or a drawn radio row, for a real click. */
    groupOptionPoint(sel, label) {
      const el = q(sel);
      if (!el) return { x: 0, y: 0, ok: false };
      const want = label.toLowerCase().trim();
      const o = [...el.querySelectorAll("button, [role=radio], [role=option], label")].find((x) => visible(x) && text(x).toLowerCase() === want);
      return o ? center(o) : { x: 0, y: 0, ok: false };
    },
    /** What the control shows as its current value. */
    shown(sel) {
      const el = q(sel);
      if (!el) return "";
      if (el.type === "checkbox" || el.type === "radio") {
        if (el.type === "radio") {
          const on = optionGroup(el).find((r) => r.checked);
          return on ? text(on.closest("label") || (on.id && on.getRootNode().querySelector(`label[for="${CSS.escape(on.id)}"]`)) || on.parentElement) || on.value : "";
        }
        return el.checked ? "checked" : "";
      }
      if (el.type === "file") {
        const wrap = el.closest('[class*="field"], [class*="upload"], [class*="file"], fieldset, div');
        return el.files && el.files.length ? el.files[0].name : /\.pdf/i.test(text(wrap)) ? text(wrap).slice(0, 80) : "";
      }
      if (el.tagName === "SELECT" && el.multiple) return [...el.selectedOptions].filter((o) => o.value !== "").map(text).join(", ");
      if (el.tagName === "SELECT") return el.selectedOptions[0] && el.value !== "" ? text(el.selectedOptions[0]) : "";
      // A search-and-pick box shows what is picked beside a search input that stays empty.
      if (el.closest(PROMPT)) return pickedIn(el.closest(PROMPT));
      if (el.tagName !== "INPUT" && el.tagName !== "TEXTAREA" && (el.getAttribute("role") === "combobox" || el.hasAttribute("aria-haspopup"))) {
        // A dropdown drawn without an input shows its value as its own text, or a placeholder when empty.
        const t = text(el);
        return /^[-–—\s]*(select|select\.\.\.|select an option|select one|choose|search|please select)?[-–—\s]*$/i.test(t) ? "" : t;
      }
      if (el.tagName !== "INPUT" && el.tagName !== "TEXTAREA") {
        // A button group: the pressed button's text.
        const on = [...el.querySelectorAll("button, [role=radio], [role=option]")].find((b) => b.getAttribute("aria-pressed") === "true" || b.getAttribute("aria-checked") === "true" || /selected|active|checked/i.test(b.className) || b.dataset.state === "on" || b.dataset.state === "checked");
        return on ? text(on) : "";
      }
      if (el.getAttribute("role") === "combobox" || el.getAttribute("aria-autocomplete") === "list") {
        const a = adapter(el);
        if (a && a.shape === "select" && typeof a.p.getValue === "function") return a.p.getValue().map((o) => labelOf(a, o)).join(", ");
        if (a && a.shape === "search") return a.p.selectedItemText || el.value || "";
        // Selectize keeps the picks as items beside an input that stays empty.
        const selectize = el.closest(".selectize-input");
        if (selectize) return [...selectize.querySelectorAll(".item")].map(text).join(", ") || el.value || "";
        // A PrimeVue list shows its choices as chips, or as the text of its label, which holds a placeholder while empty.
        const prime = primeOf(el);
        if (prime) {
          const chips = [...prime.querySelectorAll('[data-pc-name="chip"]')].map(text).filter(Boolean);
          const label = prime.querySelector('[data-pc-section="label"]');
          return chips.length ? chips.join(", ") : label && !/p-placeholder/.test(String(label.className)) ? text(label) : "";
        }
        const tags = tagsAround(el);
        if (tags.length) return tags.join(", ");
        const c = control(el);
        const single = c.querySelector('[class*="single-value"], [class*="singleValue"]');
        const multi = [...c.querySelectorAll('[class*="multi-value__label"], [class*="multiValue"]')].map(text).join(", ");
        return single ? text(single) : multi || el.value || "";
      }
      return el.value || "";
    },
    /** True when the page shows this file name, which is how an accepted upload looks once the input is replaced. */
    showsFile(name) {
      return pageWords().includes(name) || deepAll("input[type=file]").some((i) => i.files && [...i.files].some((f) => f.name === name));
    },
    blur() {
      const a = active();
      if (a && a !== document.body) a.blur();
    },
    /**
     * The error messages a page shows. Workday's class names are hashes, so its errors are found by their
     * automation ids. A bare alert role is not taken: banners and "saved" notices use it too.
     */
    errors() {
      const found = deepAll('[aria-invalid="true"], [class*="error" i], [data-automation-id*="error" i]').filter(visible).map(text).filter((t) => t && t.length < 200);
      return [...new Set(found)].slice(0, 20);
    },
    pageText() {
      return pageWords();
    },
    controlCount() {
      return document.readyState !== "loading" ? deepAll("input, select, textarea").length : -1;
    },
    /** What lies over a control at the point a click would land: empty when nothing does, else the words of the thing in the way (a cookie banner, a chat bubble). */
    coveredBy(sel) {
      const el = q(sel);
      if (!el) return "";
      const p = center(el);
      const top = at(p.x, p.y);
      if (!top || holds(el, top) || holds(top, el)) return "";
      // Workday lays a clickable sheet over its buttons: the sheet is the button, and a click on it is a click on the control.
      if (top.getAttribute("data-automation-id") === "click_filter" && top.parentElement === el.parentElement) return "";
      let box = top;
      while (box.parentElement && box.parentElement !== document.body && text(box).length < 40) box = box.parentElement;
      return text(box).slice(0, 200) || top.tagName;
    },
    /** Clicks a control from script, for the case where something lies over it and a real click cannot reach it. */
    press(sel) {
      const el = q(sel);
      if (!el) return false;
      el.click();
      return true;
    },
    clickByText(pattern) {
      const re = new RegExp(pattern, "i");
      const b = [...document.querySelectorAll("a, button, [role=button]")].find((x) => visible(x) && re.test(text(x)));
      if (!b) return { x: 0, y: 0, ok: false };
      // Where the button leads, when it is a plain link to another page.
      const a = b.closest("a[href]");
      const href = a && /^https?:/.test(a.href) && a.href.split("#")[0] !== location.href.split("#")[0] ? a.href : undefined;
      return { ...center(b), href };
    },
  };
  return "ok";
})();
