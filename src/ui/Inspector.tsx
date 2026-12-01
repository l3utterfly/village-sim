import { useState } from "react";
import { activityWords } from "../sim/words";
import { opinionWords, rumourText } from "../sim/gossip";
import { NEEDS, NEED_LABEL, band, bandWord } from "../sim/needs";
import { sim } from "../sim/sim";
import { traitWords, type Thought, type Villager } from "../sim/villager";
import { ITEMS, POCKET_SIZE } from "../world/items";
import { PLACES, placeById } from "../world/places";
import SpriteIcon from "./SpriteIcon";
import { itemSprites, poiSprites, villagerSprites } from "./worldArt";
import "./Inspector.css";

/** Where a villager is, as a short sentence. */
function whereWords(villager: Villager): string {
  if (villager.at === "home") return "At home";
  if (villager.at) return `At ${placeById(villager.at).name}`;
  return "On the road";
}

/** The five need meters, each with its band in words. */
function NeedBars({ villager }: { villager: Villager }) {
  return (
    <ul className="needs">
      {NEEDS.map((need) => {
        const value = villager.needs[need];
        return (
          <li key={need} className={`need band-${band(value)}`}>
            <span className="need-label">{NEED_LABEL[need]}</span>
            <span
              className="need-bar"
              role="meter"
              aria-label={NEED_LABEL[need]}
              aria-valuemin={0}
              aria-valuemax={100}
              aria-valuenow={Math.round(value)}
              aria-valuetext={bandWord(value)}
            >
              <span style={{ width: `${Math.round(value)}%` }} />
            </span>
            <span className="need-word">{bandWord(value)}</span>
          </li>
        );
      })}
    </ul>
  );
}

/** The numbers about a villager that stay on screen while their decisions scroll. */
function Stats({ villager }: { villager: Villager }) {
  const seen = Object.keys(villager.memory).length;
  const average =
    villager.decisions > 0 ? `${Math.round(villager.decisionMs / villager.decisions)} ms` : "– ms";
  return (
    <>
      <NeedBars villager={villager} />
      <p className="belongings">
        <span className="purse">
          <SpriteIcon sprite="gold" size={18} /> <strong>{villager.gold}</strong> gold
        </span>
        <span>
          Carrying{" "}
          {villager.pockets.length === 0 ? (
            "nothing"
          ) : (
            <span className="pockets" role="img" aria-label={villager.pockets.map((item) => ITEMS[item].one).join(", ")}>
              {villager.pockets.map((item, i) => (
                <SpriteIcon key={i} sprite={itemSprites[item]} size={18} />
              ))}
            </span>
          )}{" "}
          ({villager.pockets.length} of {POCKET_SIZE})
        </span>
      </p>
      <p className="villager-stats">
        <span>
          <strong>{seen}</strong> of {PLACES.length + Object.keys(villager.knows).length} places seen
        </span>
        <span>
          <strong>{villager.decisions}</strong> {villager.decisions === 1 ? "decision" : "decisions"}
        </span>
        <span>
          <strong>{average}</strong> each
        </span>
      </p>
    </>
  );
}

/** What this villager thinks of everyone they have an opinion of. */
function People({ villager }: { villager: Villager }) {
  const known = Object.entries(villager.opinions).sort((a, b) => b[1] - a[1]);
  return (
    <>
      <h3 className="panel-heading">Thinks of others</h3>
      {known.length === 0 ? (
        <p className="inspector-none">Has not got to know anyone yet.</p>
      ) : (
        <ul className="people">
          {known.map(([id, score]) => (
            <li key={id} className={score <= -0.5 ? "cold" : score >= 0.5 ? "warm" : undefined}>
              <span>
                {opinionWords(score)} <strong>{sim.nameOf(id)}</strong>
              </span>
              <span className="people-score">
                {score > 0 ? "+" : ""}
                {score.toFixed(1)}
              </span>
            </li>
          ))}
        </ul>
      )}
    </>
  );
}

/** The points of interest this villager knows of, how they came to, and whether they have been. */
function KnownPlaces({ villager }: { villager: Villager }) {
  const known = Object.entries(villager.knows).flatMap(([id, knowing]) => {
    const poi = sim.poi(id);
    return poi ? [{ poi, knowing }] : [];
  });
  if (known.length === 0) return null;
  return (
    <>
      <h3 className="panel-heading">Has found out about</h3>
      <ul className="news">
        {known.map(({ poi, knowing }) => (
          <li key={poi.id}>
            <p className="news-place">
              <SpriteIcon sprite={poiSprites[poi.kind]} size={22} />
              <span>
                {poi.name[0].toUpperCase()}
                {poi.name.slice(1)}, {poi.where}
              </span>
            </p>
            <p className="news-source">
              {knowing.how === "saw" ? "Saw it" : `Heard of it from ${sim.nameOf(knowing.from ?? "")}`}
              {!villager.memory[poi.id]
                ? " · has not been there"
                : villager.memory[poi.id].impression === "empty"
                  ? " · went and found nothing"
                  : " · has been there"}
            </p>
          </li>
        ))}
      </ul>
    </>
  );
}

/** The news this villager has seen or heard, and where they got it. */
function News({ villager }: { villager: Villager }) {
  return (
    <>
      <h3 className="panel-heading">News they know</h3>
      {villager.rumours.length === 0 ? (
        <p className="inspector-none">Nothing yet.</p>
      ) : (
        <ul className="news">
          {villager.rumours.map((heard) => {
            const rumour = sim.rumour(heard.rumourId);
            if (!rumour) return null;
            return (
              <li key={heard.rumourId} className={heard.believed ? undefined : "doubted"}>
                <p>{rumourText(rumour, heard.level)}</p>
                <p className="news-source">
                  {heard.from === null
                    ? "Saw it"
                    : `Heard from ${sim.nameOf(heard.from)}${heard.believed ? "" : ", and does not believe it"}`}
                  {heard.level > 0 && " · embellished"}
                </p>
              </li>
            );
          })}
        </ul>
      )}
    </>
  );
}

function ThoughtCard({
  thought,
  open,
  onToggle,
}: {
  thought: Thought;
  open: boolean;
  onToggle: () => void;
}) {
  const picked = thought.options.find((option) => option.key === thought.picked);
  return (
    <li className={`thought${open ? " open" : ""}`}>
      <button type="button" className="thought-head" aria-expanded={open} onClick={onToggle}>
        <span className="thought-chevron" aria-hidden="true">
          ›
        </span>
        <span className="thought-about">{thought.about}</span>
        <span className="thought-picked">→ {thought.picked}</span>
        <span className="option-pct">{Math.round((picked?.probability ?? 0) * 100)}%</span>
      </button>

      {open && (
        <div className="thought-body">
          <p className="thought-state">{thought.state}</p>
          <p className="thought-question">{thought.question}</p>
          <ul className="thought-options">
            {thought.options.map((option) => (
              <li key={option.key} className={option.key === thought.picked ? "picked" : undefined}>
                <div className="option-row">
                  <span className="option-key">{option.key}</span>
                  <span className="option-bar">
                    <span style={{ width: `${Math.round(option.probability * 100)}%` }} />
                  </span>
                  <span className="option-pct">{Math.round(option.probability * 100)}%</span>
                </div>
                <p className="option-text">{option.text}</p>
              </li>
            ))}
          </ul>
          <p className="thought-meta">
            {thought.remembered
              ? "Remembered from an identical earlier question"
              : `Answered in ${thought.ms} ms`}
          </p>
        </div>
      )}
    </li>
  );
}

type Props = {
  villager: Villager;
  following: boolean;
  onFollow: (follow: boolean) => void;
  onClose: () => void;
};

/**
 * Everything about one villager. Who they are and their stats stay at the top;
 * their decisions scroll underneath, with the newest one open.
 */
export default function Inspector({ villager, following, onFollow, onClose }: Props) {
  // Older decisions the user has opened. The newest is open unless they closed it.
  const [opened, setOpened] = useState<ReadonlySet<number>>(new Set());
  const [closed, setClosed] = useState<ReadonlySet<number>>(new Set());
  const newest = villager.thoughts[0]?.id;

  const isOpen = (id: number) => (id === newest ? !closed.has(id) : opened.has(id));
  const toggle = (id: number) => {
    const flip = (set: ReadonlySet<number>) => {
      const next = new Set(set);
      if (!next.delete(id)) next.add(id);
      return next;
    };
    if (id === newest) setClosed(flip);
    else setOpened(flip);
  };

  return (
    <aside className="inspector panel">
      <div className="inspector-top">
        <header className="inspector-head">
          <span className="portrait inspector-face" style={{ width: 56, height: 56 }}>
            <SpriteIcon sprite={villagerSprites[villager.id]} size={52} />
          </span>
          <div className="inspector-who">
            <h2>{villager.name}</h2>
            <p>{traitWords(villager)}</p>
          </div>
          <button
            type="button"
            className={following ? "wood-button on" : "wood-button"}
            aria-pressed={following}
            onClick={() => onFollow(!following)}
          >
            {following ? "Following" : "Follow"}
          </button>
          <button type="button" className="wood-button close" aria-label="Close" onClick={onClose}>
            ✕
          </button>
        </header>

        <p className="inspector-activity">{activityWords(villager)}</p>
        <p className="inspector-where">{whereWords(villager)}</p>
        <Stats villager={villager} />
      </div>

      <div className="inspector-log">
        <People villager={villager} />
        <KnownPlaces villager={villager} />
        <News villager={villager} />
        <h3 className="panel-heading">Decisions</h3>
        {villager.thoughts.length === 0 ? (
          <p className="inspector-none">None yet.</p>
        ) : (
          <ul className="thoughts">
            {villager.thoughts.map((thought) => (
              <ThoughtCard
                key={thought.id}
                thought={thought}
                open={isOpen(thought.id)}
                onToggle={() => toggle(thought.id)}
              />
            ))}
          </ul>
        )}
      </div>
    </aside>
  );
}
