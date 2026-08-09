import { useEffect, useMemo, useState } from "react";
import { domToPng } from "modern-screenshot";
import {
  SnagWidget,
  SnagBoard,
  installErrorBuffer,
  modernScreenshotCapture,
  type SnagMode,
} from "snagboard/react";
import type { Snag } from "snagboard";
import { createDemo } from "./demo.js";
// The copy and the seed data come from one place, and tests/site.test.ts
// asserts the behaviour these sentences promise is the behaviour you get.
import { SUGGESTED_DUPLICATE_PHRASE, SUGGESTED_SHIPPED_PHRASE } from "./promises.js";

const REPO = "https://github.com/anurieli/snagboard";
const NPM = "https://www.npmjs.com/package/snagboard";

const MODES: { key: SnagMode; label: string; blurb: string }[] = [
  {
    key: "tab",
    label: "tab",
    blurb: "A draggable tab on the edge, opening a floating card. Costs you no layout.",
  },
  {
    key: "panel",
    label: "panel",
    blurb: "A full-height docked panel, for when feedback is a real destination in your app.",
  },
  {
    key: "inline",
    label: "inline",
    blurb: "The bare composer, for a sidebar or a settings page you already own.",
  },
];

export default function App() {
  const demo = useMemo(() => createDemo(), []);
  const capture = useMemo(() => modernScreenshotCapture(domToPng), []);
  const [mode, setMode] = useState<SnagMode>("tab");
  const [filed, setFiled] = useState<Snag | null>(null);
  const [boardKey, setBoardKey] = useState(0);

  useEffect(() => installErrorBuffer(), []);

  useEffect(
    () =>
      demo.onSubmit((snag) => {
        setFiled(snag);
        setBoardKey((n) => n + 1);
        document.getElementById("board")?.scrollIntoView({ behavior: "smooth", block: "start" });
      }),
    [demo],
  );

  const widget = (
    <SnagWidget
      key={mode}
      adapter={demo.adapter}
      mode={mode}
      capture={capture}
      surface="landing page"
      meta={{ demo: "true", mode }}
    />
  );

  return (
    <>
      {mode !== "inline" && widget}

      <header className="hero">
        <nav className="nav">
          <span className="wordmark">snagboard</span>
          <div className="nav-links">
            <a href="#demo">Demo</a>
            <a href="#loop">The loop</a>
            <a href="#install">Install</a>
            <a href={REPO}>GitHub</a>
          </div>
        </nav>

        <h1>
          User feedback,
          <br />
          built for apps that agents work on.
        </h1>
        <p className="lede">
          Your users report bugs from inside your app. Your coding agent picks them up and fixes
          them. Reports land in your own database, sorted on arrival into what an agent can just
          fix and what needs you.
        </p>

        <div className="cta">
          <code className="install-line">npm i snagboard</code>
          <a className="button" href="#demo">
            Try it on this page
          </a>
        </div>

        <p className="badges">
          <span>MIT</span>
          <span>zero telemetry</span>
          <span>your database</span>
          <span>no hosted service</span>
        </p>
      </header>

      <main>
        <section className="section" id="problem">
          <h2>Your agent can ship a feature in an hour. It has no idea what is broken.</h2>
          <p>
            You build with agents now. You describe the thing, it writes the thing, it ships by
            lunch. Then a user emails you that the save button does nothing on their phone, and you
            are back to being a person who reads bug reports, works out whether they are real,
            checks whether four people said the same thing, and retypes it all into an issue so
            your agent can pick it up tomorrow.
          </p>
          <p>
            Feedback tools capture that report beautifully. Every one of them then hands it to a
            human to triage. In a workflow where the building has been automated and the deciding
            has not, that human step is the whole bottleneck.
          </p>

          <div className="lanes">
            <div className="lane lane-agent">
              <span className="lane-tag">🤖 agent</span>
              <p>
                Concrete, already broken, fixable without asking anyone.{" "}
                <em>&ldquo;Save throws on click.&rdquo;</em>
              </p>
              <span className="lane-who">Worked by your coding agent, unattended.</span>
            </div>
            <div className="lane lane-human">
              <span className="lane-tag">👤 human</span>
              <p>
                Implies a product decision. <em>&ldquo;Add a dark mode.&rdquo;</em>
              </p>
              <span className="lane-who">Worked by you, when you feel like it.</span>
            </div>
          </div>
        </section>

        <section className="section demo" id="demo">
          <h2>This page is running it</h2>
          <p>
            Not a video and not a screenshot. snagboard&rsquo;s server has no Node dependencies, so
            the whole backend is running in this tab against an in-memory store. File a report about
            this page and it goes through the same triage, the same hold, and the same duplicate
            matching an installed copy runs.
          </p>
          <p className="quiet">
            Nothing is uploaded and nothing persists. Close the tab and it is gone.
          </p>

          <div className="modes">
            {MODES.map((option) => (
              <button
                key={option.key}
                className={`mode ${mode === option.key ? "on" : ""}`}
                onClick={() => setMode(option.key)}
              >
                <code>mode=&quot;{option.key}&quot;</code>
                <span>{option.blurb}</span>
              </button>
            ))}
          </div>

          {mode === "inline" ? (
            <div className="inline-host">
              <div className="inline-chrome">
                <span>Your settings page</span>
              </div>
              {widget}
            </div>
          ) : (
            <p className="hint">
              {mode === "tab"
                ? "The tab is on the right edge of this page. Drag it up or down, then open it."
                : "The panel is docked to the right edge of this page. Open it from the tab."}
            </p>
          )}

          <div className="try">
            <h3>Worth trying while it is open</h3>
            <ul>
              <li>
                <button
                  className="link"
                  onClick={() => {
                    // Deliberate, so the error buffer has something real in it.
                    setTimeout(() => {
                      throw new Error("Demo: the save handler threw on click");
                    }, 0);
                  }}
                >
                  Throw a JS error
                </button>{" "}
                and then file a bug. The last 25 errors the page threw ride along with the report,
                because nobody has ever reliably read a stack trace to you over email.
              </li>
              <li>
                Write <em>&ldquo;{SUGGESTED_DUPLICATE_PHRASE}&rdquo;</em>. It gets linked to the
                report Dana already filed, rather than becoming a second issue.
              </li>
              <li>
                Ask for a feature. It lands in the human lane and soaks for 24 hours, so the second
                opinion arrives before the code does.
              </li>
              <li>
                Report that <em>&ldquo;{SUGGESTED_SHIPPED_PHRASE}&rdquo;</em>. It gets matched
                against the changelog and flagged as possibly already shipped.
              </li>
              <li>
                Record your screen or leave a voice note. The composer minimises while it records,
                so you can reproduce the thing you are reporting.
              </li>
            </ul>
          </div>
        </section>

        <section className="section" id="board">
          <h2>The board your agent reads</h2>
          <p>
            The same component you mount on an admin route. The owner sees everyone&rsquo;s reports.
            Everyone else sees only their own, enforced server-side in every store, which is what
            makes it safe to mount on a page any user can reach.
          </p>
          {filed && (
            <p className="filed">
              Filed. Yours landed in the <strong>{filed.lane}</strong> lane, because{" "}
              {filed.laneReason}.
              {filed.duplicateOf && " It was linked to an earlier report of the same thing."}
              {filed.possiblyShipped && " It was flagged as possibly already shipped."}
              {filed.pickableAt > Date.now() && " It is holding before anything can pick it up."}
            </p>
          )}
          <div className="board-host">
            <SnagBoard key={boardKey} adapter={demo.adapter} pollMs={0} initialLane="agent" />
          </div>
        </section>

        <section className="section" id="loop">
          <h2>Then your agent works the queue by itself</h2>
          <p>
            No dashboard to poll, no API to learn, no webhook to host. <code>next</code> returns one
            report already filtered to work that is safe to start: hold expired, not a duplicate,
            unclaimed, agent lane.
          </p>
          <pre className="terminal">
            <code>
              {`$ npx snag next --json
{
  "id": "s_8f21ac",
  "type": "bug",
  "text": "The save button on settings does nothing on my iPhone.",
  "lane": "agent",
  "route": "/settings",
  "duplicateCount": 4,
  "errors": ["TypeError: Cannot read properties of undefined (reading 'id')"]
}

$ npx snag done s_8f21ac -m "fixed in a1b2c3: saveProfile read user before the session resolved"`}
            </code>
          </pre>
          <p>
            Agents can read, claim, comment, and close. They deliberately{" "}
            <strong>cannot file reports</strong>, because an agent-filed report carries the
            agent&rsquo;s paraphrase instead of the person&rsquo;s words and none of the page
            context.
          </p>
        </section>

        <section className="section" id="pain">
          <h2>The pain, specifically</h2>
          <table className="pain">
            <thead>
              <tr>
                <th>What normally happens</th>
                <th>What snagboard does</th>
              </tr>
            </thead>
            <tbody>
              <tr>
                <td>&ldquo;It&rsquo;s broken&rdquo; with no browser, no route, no error.</td>
                <td>
                  Every report carries the URL, route, viewport, browser, and the last 25 JS errors
                  the page threw. The reporter types one sentence.
                </td>
              </tr>
              <tr>
                <td>Five people report one bug. You file five issues.</td>
                <td>
                  The fifth report links to the first, and the first says &ldquo;5 people reported
                  this&rdquo;. One issue reaches your tracker.
                </td>
              </tr>
              <tr>
                <td>You build a feature request the day it arrives, from one person&rsquo;s opinion.</td>
                <td>
                  Features and tweaks soak for 24 hours before anything can pick them up, so the
                  second opinion arrives before the code does.
                </td>
              </tr>
              <tr>
                <td>Someone reports a bug you fixed last week on a stale build.</td>
                <td>
                  It is matched against your <code>CHANGELOG.md</code> and flagged as possibly
                  already shipped, before anyone touches code.
                </td>
              </tr>
              <tr>
                <td>Your agent confidently builds the wrong thing from a vague request.</td>
                <td>
                  Anything needing a decision goes to the human lane and your agent never sees it.
                </td>
              </tr>
            </tbody>
          </table>
        </section>

        <section className="section" id="install">
          <h2>Install</h2>
          <p>Paste this at your coding agent. It is the whole job.</p>
          <blockquote className="prompt">
            Install snagboard in this project. Read <code>node_modules/snagboard/AGENTS.md</code>{" "}
            first. Run <code>npx snag init --wire-agents</code>, replace the{" "}
            <code>resolveViewer</code> TODO with our real session lookup, mount{" "}
            <code>&lt;SnagWidget&gt;</code> inside the signed-in tree and{" "}
            <code>&lt;SnagBoard&gt;</code> on an admin route, then run <code>npx snag doctor</code>{" "}
            and show me the output.
          </blockquote>

          <p>By hand it is four steps.</p>
          <ol className="steps">
            <li>
              <h3>Scaffold</h3>
              <pre className="terminal">
                <code>{`npm i snagboard
npx snag init`}</code>
              </pre>
              <p>
                In a Next.js App Router project this writes the route, the adapter, and a board
                page. It never overwrites a file that already exists.
              </p>
            </li>
            <li>
              <h3>Tell it who the viewer is</h3>
              <p>
                The one thing only you can write. snagboard ships no login, no user table, and no
                roles.
              </p>
              <pre className="terminal">
                <code>{`const handler = createSnagHandler({
  store: sqlStore({ query }),
  async resolveViewer(request) {
    const session = await auth(request)   // YOUR session lookup
    if (!session) return null             // null means 401 for everything
    return {
      id: session.user.id,
      label: session.user.name,
      isOwner: session.user.email === process.env.SNAG_OWNER_EMAIL,
    }
  },
  agentToken: process.env.SNAG_AGENT_TOKEN,
})`}</code>
              </pre>
            </li>
            <li>
              <h3>Mount it</h3>
              <pre className="terminal">
                <code>{`import { SnagWidget, SnagBoard, installErrorBuffer, createHttpAdapter } from "snagboard/react"
import "snagboard/styles.css"

const snag = createHttpAdapter()   // defaults to /api/snag
installErrorBuffer()               // once at app start

<SnagWidget adapter={snag} />      // inside the signed-in tree
<SnagBoard adapter={snag} />       // any route`}</code>
              </pre>
            </li>
            <li>
              <h3>Check it</h3>
              <pre className="terminal">
                <code>npx snag doctor</code>
              </pre>
              <p>
                It fails loudly on the mistake that actually bites: a file-backed store on a
                serverless host, where the filesystem is ephemeral and every report disappears on
                your next deploy.
              </p>
            </li>
          </ol>
        </section>

        <section className="section" id="agents">
          <h2>Connecting your agents is the point</h2>
          <div className="cards">
            <div className="card">
              <h3>The skill</h3>
              <p>
                <code>snag init</code> writes <code>.claude/skills/snagboard/SKILL.md</code> into
                your project. Your agent gets the loop and the rules that keep it safe: never touch
                the human lane, never work a duplicate, and <code>done</code> means fixed.
              </p>
            </div>
            <div className="card">
              <h3>Your own agent docs</h3>
              <p>
                <code>snag init --wire-agents</code> appends a short fenced block to your{" "}
                <code>AGENTS.md</code> or <code>CLAUDE.md</code>. Without it, the session that
                installs snagboard is the only one that ever knows it exists, because agents read
                your docs and never <code>node_modules</code>.
              </p>
            </div>
            <div className="card">
              <h3>Against a deployed app</h3>
              <pre className="terminal small">
                <code>{`export SNAG_URL=https://app.com/api/snag
export SNAG_TOKEN=$SNAG_AGENT_TOKEN
npx snag next --json`}</code>
              </pre>
              <p>Locally there is nothing to configure. The CLI reads the store directly.</p>
            </div>
          </div>
        </section>

        <section className="section" id="honest">
          <h2>What it is not</h2>
          <p>
            It is not a replacement for Usersnap, Marker.io, or BugHerd if what you want is a team
            inbox, SLA reporting, seats, and a hosted dashboard someone else keeps running. Those
            are better at that, and they should be, because it is their product.
          </p>
          <p>
            snagboard is for the case where the person fixing the bug is a coding agent you already
            run, the queue should live in your own database, and the triage step is the part you
            want gone. There is no account to make, no seat to buy, and nothing phones home. If you
            outgrow it, the data is in your tables and the whole type surface is one file.
          </p>
        </section>
      </main>

      <footer className="footer">
        <span className="wordmark">snagboard</span>
        <div className="footer-links">
          <a href={REPO}>GitHub</a>
          <a href={NPM}>npm</a>
          <a href={`${REPO}/blob/main/docs/configuration.md`}>Configuration</a>
          <a href={`${REPO}/blob/main/AGENTS.md`}>AGENTS.md</a>
        </div>
        <span className="quiet">MIT. Built by Ariel Nurieli.</span>
      </footer>
    </>
  );
}
