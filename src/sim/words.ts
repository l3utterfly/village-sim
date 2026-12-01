/** A villager's activity, put into words for the interface. */
import { placeById } from "../world/places";
import type { Villager } from "./villager";

/** What a villager is doing, in a few words. */
export function activityWords(villager: Villager): string {
  if (villager.chattingWith) return `Chatting with ${villager.chattingWith.name}`;
  const activity = villager.activity;
  switch (activity.kind) {
    case "idle":
      return "Standing about";
    case "thinking":
      return `Thinking: ${activity.about}`;
    case "walking":
      return activity.to === "home"
        ? "Walking home"
        : `Walking to ${placeById(activity.to).name}`;
    case "seeking":
      return `Going to talk to ${activity.who}`;
    case "lingering":
      return activity.doing[0].toUpperCase() + activity.doing.slice(1);
    case "sleeping": {
      const seconds = Math.max(0, Math.ceil((activity.wakesAt - performance.now()) / 1000));
      return `Sleeping, ${seconds} s left`;
    }
    case "stuck":
      return `Cannot decide: ${activity.why}`;
  }
}

/** The short text shown above a villager on the map. */
export function bubbleWords(villager: Villager): string | null {
  if (villager.chattingWith) return `💬 ${villager.chattingWith.name}`;
  const activity = villager.activity;
  switch (activity.kind) {
    case "idle":
      return null;
    case "thinking":
      return `💭 ${activity.about}`;
    case "walking":
      return `→ ${activity.to === "home" ? "home" : placeById(activity.to).name}`;
    case "seeking":
      return `→ ${activity.who}`;
    case "lingering":
      return `${activity.emoji} ${activity.doing}`;
    case "sleeping":
      return "😴 sleeping";
    case "stuck":
      return "⚠️ cannot decide";
  }
}
