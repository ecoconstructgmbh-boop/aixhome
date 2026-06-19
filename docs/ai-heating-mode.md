# AI Heating Mode

AI Heating Mode is a forecast-based heating mode. It is not ML in the first version. It is an explainable control layer that uses weather forecast, room temperature, time of day, and simple room inertia rules to pick a heating target before comfort is lost.

## Goals

- Save energy without making the room feel cold.
- Heat before a cold period when that is cheaper than reacting late.
- Avoid aggressive heating when warmer weather is coming soon.
- Keep a stable comfort band instead of chasing one exact number.
- Explain every AI decision in the UI.

## Default Values

- Comfort: 22°C
- Eco: 18°C
- Off/frost target: 4°C
- AI normal comfort band: 20.5-22°C
- AI night band: 18.5-20°C
- AI preheat cap: 22.5°C
- AI hard range: 4-30°C

The 22.5°C preheat cap is not a technical maximum. It is the default energy-conscious upper comfort limit. Higher preheat targets usually increase heat loss and should require an explicit user preference.

## Inputs

- Current room temperature.
- Current outside temperature.
- 24-hour hourly weather forecast.
- Weather trend over the next 3-6 hours.
- Time of day.
- Optional future inputs:
  - occupancy;
  - user schedule;
  - window-open detection;
  - room heating/cooling rate;
  - energy price;
  - solar gain by room orientation.

## Scenarios

### Cold Weather Coming

If the outside temperature is expected to drop meaningfully in the next few hours, AI raises the target before the cold period.

Example:

- Room: 21°C
- Outside now: 8°C
- Forecast in 4 hours: 0°C
- AI target: 22-22.5°C
- Reason: "Preheating before colder weather"

### Cold Now, Warmer Soon

If it is cold now but forecast says warmer weather is coming soon, AI avoids pushing to full comfort too early.

Example:

- Room: 20.7°C
- Outside now: 1°C
- Forecast in 3 hours: 8°C
- AI target: 20.5-21°C
- Reason: "Saving energy, warmer weather soon"

### Night Mode

At night AI lowers the target unless the user asks for higher comfort.

Default:

- 22:30-06:00
- AI target: 18.5-19.5°C
- Reason: "Night eco range"

Before morning, AI can preheat so the room is comfortable by wake-up time.

### Mild Stable Weather

If forecast is stable and mild, AI stays near the middle of the comfort band.

Default:

- AI target: 21°C
- Reason: "Stable weather, balanced comfort"

### Window Open Detection

Future version:

- If room temperature drops sharply, AI pauses heating for 10-15 minutes.
- If the drop continues, it assumes ventilation and avoids wasting energy.
- When temperature stabilizes, it resumes the selected comfort strategy.

## First Implementation Rules

The first app implementation uses these simple rules:

1. Read the next 24 hours from Open-Meteo.
2. Compare outside temperature now with the forecast 3 and 6 hours ahead.
3. Detect night hours.
4. Pick a target:
   - night: 19°C;
   - cold drop soon: 22.5°C;
   - warmer soon: 20.5°C;
   - already warm room: 20.5-21°C;
   - stable weather: 21.5°C;
   - minimum protection: 4°C.
5. Clamp target to 4-30°C.
6. Show a human-readable reason.

## Future Versions

### V2: Room Learning

Measure:

- heating rate: °C gained per hour while heating;
- cooling rate: °C lost per hour while not heating;
- room thermal mass.

AI can then start preheating at the right time instead of using a fixed rule.

### V3: Presence And Schedule

Use:

- phone presence;
- user schedule;
- room usage patterns.

AI can heat only the rooms that matter before the user needs them.

### V4: Energy Optimization

Use:

- energy price;
- measured heating power;
- room loss model.

AI can optimize comfort against actual cost.
