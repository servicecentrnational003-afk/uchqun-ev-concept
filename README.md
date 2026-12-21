# UCHQUN — electric car sharing in Tashkent (concept)

**Live:** https://servicecentrnational003-afk.github.io/uchqun-ev-concept/

A concept landing page for a fictional EV car-sharing service in Tashkent. The whole first screen is a live 3D night map of the city:

- 73 000 buildings, roads, water, parks and metro stations from **OpenStreetMap**, baked into compact binaries (`scripts/bake.py` → `data/*.bin`);
- realistic night lighting: ~80 000 street lamps baked into a light map that lights asphalt, facades, trees and water;
- a simulated fleet driving the real street graph — tap a free (orange) car and the camera flies to it;
- scroll-driven camera: chase a car, top-down service zone, flight to a charging hub;
- RU / UZ / EN.

Built with Three.js (WebGL2), plain HTML/CSS/JS, no build step.

## Credits
- Map data © OpenStreetMap contributors, ODbL.
- Photos are AI-generated (ChatGPT).
- UCHQUN, the car, prices and hubs are fictional. Not affiliated with any real company.

Concept by SFX Studio.
