"use strict";

const ID = "car-demo";
const TITLE = "Build a car with Rivet";
const CAR_WELCOME = "Ready to build a car? Choose Start building.";
const COLORS = Object.freeze({
  coral: { label: "Coral", names: ["coral", "red"] },
  sky: { label: "Sky blue", names: ["sky blue", "blue", "sky"] },
  mint: { label: "Mint green", names: ["mint green", "green", "mint"] },
});

const STEPS = Object.freeze([
  {
    id: "body", title: "Build the body",
    prompt: "Look at the workbench in Blender. Choose Build the body to give our car a sturdy base.",
    command: "Build the body", phrases: ["build the body", "add the body", "make the body", "add the chassis", "build the chassis"],
  },
  {
    id: "wheels", title: "Give it four wheels",
    prompt: "There’s the body in Blender. Add the wheels, two up front and two at the back.",
    command: "Add the wheels", phrases: ["add the wheels", "add four wheels", "add wheels", "put on the wheels"],
  },
  {
    id: "cabin", title: "Make room for a driver",
    prompt: "Can you spot the wheels? Add the cabin to give the driver a seat and windows.",
    command: "Add the cabin", phrases: ["add the cabin", "add a cabin", "build the cabin", "add the roof"],
  },
  {
    id: "paint", title: "Pick your paint",
    prompt: "Look for the cabin windows in Blender. Pick coral, sky blue, or mint green for the body.",
    command: "Paint it blue",
  },
  {
    id: "details", title: "Light the way",
    prompt: "There’s your new color! Add the lights so the driver can see and be seen.",
    command: "Add the lights", phrases: ["add the lights", "add lights", "add headlights", "add the headlights"],
  },
]);

function carFinishingLine(colorLabel) {
  return `You built a ${colorLabel.toLowerCase()} car! Find the four wheels, the windows, and the lights in Blender.`;
}

const CAR_NARRATION = new Map([
  [CAR_WELCOME, "welcome.mp3"],
  ...STEPS.map(({ id, prompt }) => [prompt, `${id}.mp3`]),
  ...Object.entries(COLORS).map(([id, { label }]) => [carFinishingLine(label), `finish-${id}.mp3`]),
]);

function carProgress(value) {
  if (!Array.isArray(value?.completed) || value.completed.length > STEPS.length ||
      !value.completed.every((stage, index) => stage === STEPS[index].id) ||
      (value.completed.includes("paint") ? !Object.hasOwn(COLORS, value.color) : value.color !== null)) {
    throw new Error("Blender did not send the car’s build progress. Check the scene and try again.");
  }
  return { completed: value.completed, color: value.color };
}

function carCommand(text, step) {
  const phrase = typeof text === "string" && text.length <= 120 ? text.toLowerCase().trim()
    .replace(/[.!]+$/, "").replace(/\s+/g, " ")
    .replace(/^please /, "").replace(/,? please$/, "") : "";
  if (step.id === "paint") {
    // Local dictation can hear "paint it blue" as "painted blue."
    const colorName = phrase.replace(/^(paint it|paint the car|paint the body|painted|make it) /, "");
    const color = Object.keys(COLORS).find((key) => COLORS[key].names.includes(colorName));
    if (color) return { action: "paint", color };
  } else if (step.phrases.includes(phrase)) {
    return { action: step.id };
  }
  return null;
}

module.exports = { ID, TITLE, CAR_WELCOME, CAR_NARRATION, COLORS, STEPS, carProgress, carCommand, carFinishingLine };
