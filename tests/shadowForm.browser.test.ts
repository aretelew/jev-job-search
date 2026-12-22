/**
 * A form drawn inside web components, the way SmartRecruiters draws its own, read and set through a real
 * Chrome. Every box sits in the open shadow root of a component, with its label beside it in the same root.
 * The city box is a search box nested two components deep, whose suggestions are rows drawn in shadow roots
 * of their own, the words slotted in from the page as elements of its own. The Next button takes its word from a slot too. The form
 * listens outside the components, so it hears only events that cross a shadow boundary. A second page has a
 * plain form and a cookie banner drawn in a shadow root, which is not part of the application. Skipped where
 * Chrome is not installed.
 */
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { createServer, type Server } from "node:http";
import { tmpdir } from "node:os";
import path from "node:path";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { applyFills, uploadFile } from "../src/browser/fill.js";
import { pickNext } from "../src/browser/report.js";
import { dump, goto, shownValues } from "../src/browser/session.js";
import { BROWSER } from "../src/config.js";
import { fileBoxWants } from "../src/forms/mapForm.js";
import { ProfileSchema } from "../src/profile/schema.js";
import { startChrome, type TestChrome } from "./helpers/chrome.js";

const example = ProfileSchema.parse(JSON.parse(readFileSync(new URL("../data/profile.example.json", import.meta.url), "utf8")));

// The components. Each draws its parts in an open shadow root, as SmartRecruiters' do.
const COMPONENTS = `<script>
const shadow = (host, html) => { const r = host.attachShadow({ mode: "open" }); r.innerHTML = html; return r; };
let n = 0;
customElements.define("x-input", class extends HTMLElement {
  connectedCallback() {
    if (this.shadowRoot) return;
    // An id numbered on each render, the way SmartRecruiters numbers some of its own.
    const id = this.id || "spl-form-element_" + n++;
    const star = this.hasAttribute("required") ? "*" : "";
    shadow(this, '<div><label for="' + id + '">' + this.getAttribute("label") + star + '</label><div><input id="' + id + '" type="' + (this.getAttribute("type") || "text") + '"' + (this.hasAttribute("required") ? ' aria-required="true"' : "") + (this.getAttribute("role-in") ? ' role="combobox" aria-autocomplete="list" aria-controls="' + this.getAttribute("role-in") + '"' : "") + '></div></div>');
  }
});
customElements.define("x-item", class extends HTMLElement {
  connectedCallback() { if (!this.shadowRoot) shadow(this, '<div role="option" style="padding:4px"><slot></slot></div>'); }
});
customElements.define("x-autocomplete", class extends HTMLElement {
  connectedCallback() {
    if (this.shadowRoot) return;
    const r = shadow(this, '<x-input label="City" required role-in="menu-city"></x-input><div id="menu-city" role="listbox"></div>');
    const list = r.getElementById("menu-city");
    const box = () => r.querySelector("x-input").shadowRoot.querySelector("input");
    const places = ["Chicago, IL, US", "Chicago Heights, IL, US", "Springfield, IL, US"];
    customElements.whenDefined("x-input").then(() => {
      box().addEventListener("input", () => {
        list.innerHTML = "";
        const typed = box().value.toLowerCase();
        if (typed.length < 3) return;
        for (const p of places.filter((p) => p.toLowerCase().includes(typed))) {
          const item = document.createElement("x-item");
          // The words come in elements of the page's own, as SmartRecruiters slots them, so the point of a row is on one of those.
          const words = document.createElement("div");
          words.innerHTML = "<span></span>";
          words.firstChild.textContent = p;
          item.append(words);
          item.addEventListener("click", () => { box().value = p; list.innerHTML = ""; });
          list.append(item);
        }
      });
    });
  }
});
customElements.define("x-dropzone", class extends HTMLElement {
  connectedCallback() { if (!this.shadowRoot) shadow(this, '<div><label for="spl-dropzone-file-input-' + n++ + '">Choose a file or drop it here</label><input type="file" id="spl-dropzone-file-input-' + (n - 1) + '" style="display:none"><span>10MB size limit</span></div>'); }
});
// A label as SmartRecruiters draws it: the question slotted in from the page, then the component's own required mark.
const LABEL = (id, forId) => '<label id="' + id + '" for="' + forId + '"><span><slot name="label-content"></slot><span aria-hidden="true">*</span></span></label>';
customElements.define("x-question", class extends HTMLElement {
  connectedCallback() {
    if (this.shadowRoot) return;
    const id = "spl-form-element_" + n++;
    shadow(this, '<div>' + LABEL(id + "-label", id) + '<input id="' + id + '" type="text" aria-required="true"></div>');
  }
});
// A radio group: a fieldset around a slot, named by the label beside it. Its rows are the page's own children, slotted in.
customElements.define("x-radio-group", class extends HTMLElement {
  connectedCallback() {
    if (this.shadowRoot) return;
    const id = "spl-form-element_" + n++;
    shadow(this, LABEL(id + "-label", id) + '<fieldset role="radiogroup" aria-labelledby="' + id + '-label" aria-required="true"><slot></slot></fieldset>');
  }
});
// A radio row draws its word inside its own root, from its label attribute, and keeps its state in aria-checked.
customElements.define("x-radio", class extends HTMLElement {
  connectedCallback() {
    if (this.shadowRoot) return;
    this.setAttribute("role", "radio");
    this.setAttribute("aria-checked", "false");
    shadow(this, '<label><span>' + this.getAttribute("label") + '</span></label><div style="width:12px;height:12px;border:1px solid"></div>');
    this.addEventListener("click", () => { for (const r of this.parentElement.querySelectorAll("x-radio")) r.setAttribute("aria-checked", String(r === this)); });
  }
});
// SmartRecruiters' list of several choices: the search box is slotted into a tag list, which draws each choice as a tag in its own root.
customElements.define("spl-tags-list", class extends HTMLElement {
  connectedCallback() { if (!this.shadowRoot) shadow(this, '<div class="items">' + (this.dataset.picked || "").split("|").filter(Boolean).map((p) => '<spl-tag label="' + p + '"></spl-tag>').join("") + '</div><slot name="suffix"></slot>'); }
});
customElements.define("x-button", class extends HTMLElement {
  connectedCallback() { if (!this.shadowRoot) shadow(this, '<button type="button"><slot></slot></button>'); }
});
// The form keeps its own copy of each value, from the events it hears outside the components.
window.heard = {};
document.addEventListener("input", (e) => { const t = e.composedPath()[0]; if (t && t.id) window.heard[t.id] = t.value; });
</script>`;

const SHADOW_PAGE = `<!doctype html><html><head><meta charset="utf-8"><title>Easy apply - Software Engineer Intern</title></head><body>
${COMPONENTS}
<h1>Software Engineer Intern</h1>
<div data-test="easy-apply"><p>Choose an option to autocomplete your application. You can still fill your profile manually.</p><x-dropzone data-test="apply-with-resume-container"></x-dropzone></div>
<h2>Personal information</h2>
<div data-test="personal-info-first-name"><x-input id="first-name-input" label="First name" required></x-input></div>
<div data-test="personal-info-last-name"><x-input id="last-name-input" label="Last name" required></x-input></div>
<div data-test="personal-info-email"><x-input id="email-input" type="email" label="Email" required></x-input></div>
<div data-test="personal-info-location"><x-autocomplete data-test="location-autocomplete"></x-autocomplete></div>
<h2>Your profiles</h2>
<div data-test="web"><x-input id="linkedin-input" label="LinkedIn"></x-input></div>
<div data-test="resume-upload-container"><p>Resume *</p><x-dropzone data-test="resume-upload"></x-dropzone></div>
<div data-test="footer-next"><x-button>Next</x-button></div>
</body></html>`;

// The screening page, drawn as SmartRecruiters draws it: the form is a component, and each question a component inside it.
const SCREENING_PAGE = `<!doctype html><html><head><meta charset="utf-8"><title>Preliminary questions - Software Engineer Intern</title></head><body>
${COMPONENTS}
<x-screening data-test="screening-questions-form"></x-screening>
<script>
// A question asked after several paragraphs of notice, longer than a label is kept: the question at its end must survive.
const NOTICE = "EXPORT COMPLIANCE ASSESSMENT " + "Please read the notice that follows with care before you answer. ".repeat(14) + "Are you a citizen or a lawful permanent resident of the country where the job is located?";
customElements.define("x-screening", class extends HTMLElement {
  connectedCallback() {
    if (this.shadowRoot) return;
    shadow(this, '<x-question id="question_postal"><span slot="label-content">What is your postal code?</span></x-question>'
      + '<x-radio-group><span slot="label-content">Are you legally authorized to work in the country where the job is located without restrictions?</span><x-radio label="Yes" value="1"></x-radio><x-radio label="No" value="0"></x-radio></x-radio-group>'
      + '<x-radio-group><span slot="label-content">Will you now or in the future require sponsorship for employment visa status?</span><x-radio label="Yes" value="1"></x-radio><x-radio label="No" value="0"></x-radio></x-radio-group>'
      + '<x-question id="question_export"><span slot="label-content">' + NOTICE + '</span></x-question>'
      + '<p>Additional attachments</p><x-dropzone></x-dropzone>');
  }
});
</script>
<div data-test="footer-next"><x-button>Submit</x-button></div>
</body></html>`;

// A second page with no file box and no email box on it: only questions, and the button that sends them.
const QUESTIONS_PAGE = SCREENING_PAGE.replace("<p>Additional attachments</p><x-dropzone></x-dropzone>", "");
// A posting with no form, under a chat window that floats over it with a box and a button of its own.
const CHAT_PAGE = `<!doctype html><html><head><meta charset="utf-8"><title>Software Engineer Intern</title></head><body>
${COMPONENTS}
<h1>Software Engineer Intern</h1><p>What you will do</p>
<div style="position:fixed;right:0;bottom:0"><x-input id="chat" label="Ask us anything"></x-input><x-button>Continue</x-button></div>
</body></html>`;

// Two such lists, one with its choices made and one with none.
const TAGS_PAGE = `<!doctype html><html><head><meta charset="utf-8"><title>Preliminary questions</title></head><body>
${COMPONENTS}
<spl-tags-list data-picked="Computer Science|Data Science"><input slot="suffix" id="major" type="text" role="combobox"></spl-tags-list>
<spl-tags-list><input slot="suffix" id="places" type="text" role="combobox"></spl-tags-list>
</body></html>`;

// What SmartRecruiters' form page shows instead of the form when DataDome wants a person to prove themselves.
const BOT_CHECK_PAGE = `<!doctype html><html><head><meta charset="utf-8"><title>smartrecruiters.com</title></head><body>
<iframe src="https://geo.captcha-delivery.com/captcha/?initialCid=test" width="100%" height="500"></iframe></body></html>`;

// A plain form, with a cookie banner a consent tool draws in a shadow root of its own.
const PLAIN_PAGE = `<!doctype html><html><head><meta charset="utf-8"><title>Apply</title></head><body>
${COMPONENTS}
<form><label for="name">Full name</label><input id="name" type="text"><label for="mail">Email</label><input id="mail" type="email"><button type="submit">Submit application</button></form>
<div id="consent"></div>
<script>document.getElementById("consent").attachShadow({ mode: "open" }).innerHTML = '<label><input type="checkbox" id="analytics"> Analytics cookies</label><input type="email" placeholder="Newsletter"><button>Accept all</button>';</script>
</body></html>`;

describe.skipIf(!existsSync(BROWSER.chromePath))("a form drawn in web components, in a real browser", () => {
  let chrome: TestChrome;
  let server: Server;
  let base = "";
  const folder = mkdtempSync(path.join(tmpdir(), "jev-shadow-"));
  const resume = path.join(folder, "Resume.pdf");
  writeFileSync(resume, "%PDF-1.4\n% made up for a test\n");

  beforeAll(async () => {
    // No frame is loaded: the bot check's frame is named in the page and never fetched, so the test stays offline.
    server = createServer((req, res) => res.writeHead(200, { "content-type": "text/html", "content-security-policy": "frame-src 'none'" }).end(req.url === "/plain" ? PLAIN_PAGE : req.url === "/questions" ? QUESTIONS_PAGE : req.url === "/tags" ? TAGS_PAGE : req.url === "/chat" ? CHAT_PAGE : req.url === "/check" ? BOT_CHECK_PAGE : req.url === "/screening" ? SCREENING_PAGE : SHADOW_PAGE));
    await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
    base = `http://127.0.0.1:${(server.address() as { port: number }).port}`;
    chrome = await startChrome();
  }, 30_000);

  afterAll(async () => {
    await chrome?.close();
    await new Promise((resolve) => server?.close(resolve));
    rmSync(folder, { recursive: true, force: true });
  });

  it("reads every box inside the components, under its own label, and the Next button by its slotted word", async () => {
    const page = await chrome.tab();
    await goto(page, `${base}/apply`);
    const d = await dump(page);
    expect(d.fields.map((f) => [f.kind, f.label, f.required])).toEqual([
      ["file", "Choose an option to autocomplete your application. You can still fill your profile manually. (Choose a file or drop it here)", false],
      ["text", "First name", true],
      ["text", "Last name", true],
      ["email", "Email", true],
      ["combobox", "City", true],
      ["text", "LinkedIn", false],
      ["file", "Resume (Choose a file or drop it here)", true],
    ]);
    // Each box is found again through the components around it, by names that stay put: never a numbered id.
    expect(d.fields.every((f) => f.selector.includes(" >>> "))).toBe(true);
    expect(d.fields.some((f) => /spl-form-element_\d|file-input-\d/.test(f.selector))).toBe(false);
    expect(d.fields[1]!.selector).toBe("#first-name-input >>> #first-name-input");
    // The box that reads a resume to fill the form is not the application's resume.
    expect(d.fields.filter((f) => f.kind === "file").map((f) => fileBoxWants(f))).toEqual(["autofill", "resume"]);
    expect(pickNext(d.submitSelectors)?.text).toBe("Next");
    page.close();
  }, 60_000);

  it("fills the boxes so the form outside the components hears them, and reads them back", async () => {
    const page = await chrome.tab();
    await goto(page, `${base}/apply`);
    const d = await dump(page);
    const at = (label: string) => d.fields.find((f) => f.label === label)!.selector;
    const fills = [
      { selector: at("First name"), kind: "text", value: "Alex" },
      { selector: at("Email"), kind: "email", value: "alex@example.com" },
      { selector: at("City"), kind: "combobox", value: "Chicago, IL, US" },
    ];
    expect(await applyFills(page, fills, example)).toEqual([]);
    expect(await shownValues(page, fills.map((f) => f.selector))).toEqual(["Alex", "alex@example.com", "Chicago, IL, US"]);
    const heard = await page.evaluate<Record<string, string>>("window.heard");
    expect(heard["first-name-input"]).toBe("Alex");
    expect(heard["email-input"]).toBe("alex@example.com");
    page.close();
  }, 60_000);

  it("reads each screening question by the words slotted into its label, and a radio group whose rows are slotted in", async () => {
    const page = await chrome.tab();
    await goto(page, `${base}/screening`);
    const d = await dump(page);
    const asked = d.fields.filter((f) => f.kind !== "file").map((f) => [f.kind, f.label, f.required, f.options.map((o) => o.label)]);
    expect(asked).toEqual([
      ["text", "What is your postal code?", true, []],
      ["text", expect.stringMatching(/^EXPORT COMPLIANCE ASSESSMENT Please read .* … .*Are you a citizen or a lawful permanent resident of the country where the job is located\?$/), true, []],
      ["radio", "Are you legally authorized to work in the country where the job is located without restrictions?", true, ["Yes", "No"]],
      ["radio", "Will you now or in the future require sponsorship for employment visa status?", true, ["Yes", "No"]],
    ]);
    // The middle of the notice is what goes, so the label stays inside the dump's bound.
    expect(String(asked[1]![1]).length).toBeLessThanOrEqual(700);
    page.close();
  }, 60_000);

  it("reads a later page that asks for no file and no email, and not a chat window over a page with no form", async () => {
    const page = await chrome.tab();
    await goto(page, `${base}/questions`);
    const d = await dump(page);
    expect(d.fields.map((f) => f.kind)).toEqual(["text", "text", "radio", "radio"]);
    expect(d.submitSelectors.join()).toContain("Submit");
    await goto(page, `${base}/chat`);
    expect((await dump(page)).fields).toEqual([]);
    page.close();
  }, 60_000);

  it("picks a choice in a radio group whose rows are slotted in, and reads it back", async () => {
    const page = await chrome.tab();
    await goto(page, `${base}/screening`);
    const radios = (await dump(page)).fields.filter((f) => f.kind === "radio");
    const fills = [
      { selector: radios[0]!.selector, kind: "radio", value: "Yes" },
      { selector: radios[1]!.selector, kind: "radio", value: "No" },
    ];
    expect(await applyFills(page, fills, example)).toEqual([]);
    expect(await shownValues(page, fills.map((f) => f.selector))).toEqual(["Yes", "No"]);
    page.close();
  }, 60_000);

  it("reads the choices a list of several shows as tags, and none from a list left empty", async () => {
    const page = await chrome.tab();
    await goto(page, `${base}/tags`);
    expect(await shownValues(page, ["#major", "#places"])).toEqual(["Computer Science, Data Science", ""]);
    page.close();
  }, 60_000);

  it("puts the resume on the file box inside a component", async () => {
    const page = await chrome.tab();
    await goto(page, `${base}/apply`);
    const box = (await dump(page)).fields.find((f) => f.label.startsWith("Resume"))!;
    expect(await uploadFile(page, box.selector, resume)).toBeUndefined();
    expect(await page.awj<boolean>("showsFile", "Resume.pdf")).toBe(true);
    page.close();
  }, 60_000);

  it("knows a bot check that stands before the form, and nothing else for one", async () => {
    const page = await chrome.tab();
    await goto(page, `${base}/check`);
    const d = await dump(page);
    expect(d.botCheck).toBe(true);
    expect(d.fields).toEqual([]);
    await goto(page, `${base}/apply`);
    expect((await dump(page)).botCheck).toBe(false);
    page.close();
  }, 60_000);

  it("leaves a cookie banner drawn in a shadow root out of a plain form", async () => {
    const page = await chrome.tab();
    await goto(page, `${base}/plain`);
    const d = await dump(page);
    expect(d.fields.map((f) => f.label)).toEqual(["Full name", "Email"]);
    expect(d.submitSelectors.some((s) => /Accept all/.test(s))).toBe(false);
    page.close();
  }, 60_000);
});
