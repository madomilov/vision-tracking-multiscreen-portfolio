// The words. Same facts as the CV page (cv.html). `at` places each object: how far across and up the
// screen (-0.5 to 0.5) and how deep, in screen widths. `tall` is the layout for phones held upright.
export const projects = [
  {
    id: 'bikes', name: 'Bike counter', at: [-0.36, 0.13, -0.45], tall: [-0.22, 0.36, -0.3],
    title: 'A camera that counts bikes',
    body: 'At CycleZen in Barcelona I led development of a real-time vision system for bike lanes, using YOLO detection and tracking. It processed 100 hours of footage at 96% accuracy.',
    action: 'Send a cyclist',
    meta: 'Lead developer, remote, August 2025 to October 2026. Presented at 4YFN, Mobile World Congress, in March 2026. The bikes here are simulated.',
  },
  {
    id: 'ring', name: 'Ring mouse', at: [-0.17, -0.04, -0.28], tall: [0.24, 0.24, -0.2],
    title: 'A mouse you wear',
    body: 'A ring built on an ESP32. My firmware reads motion from an IMU over I²C and reports to the computer as a standard Bluetooth mouse. The one here tilts as you move.',
    link: ['Read the build on Hackster', 'https://www.hackster.io/madomilovtimur'],
    meta: 'Personal project, September 2026. This is an illustration, not the build files.',
  },
  {
    id: 'voxels', name: 'You, in cubes', at: [0.03, 0.13, -0.6], tall: [-0.22, 0.1, -0.3],
    title: 'You, in cubes',
    body: 'I won the University of Lleida hackathon with an AI vision system that turned live camera feeds into 3D voxel objects inside the Godot Engine, built and run during the event. Turn on the camera and this one becomes you.',
    meta: 'Hackathon winner, November 2025. This is a browser take on the idea.',
  },
  {
    id: 'panel', name: 'Touch panel', at: [0.215, -0.05, -0.25], tall: [0.24, -0.03, -0.2],
    title: 'Panels that run buildings',
    body: 'At Electroso I designed and programmed Crestron touch panels for 6 home-automation and commercial installations over 7 months, then tested and debugged them before handover. This one runs the lights in every window.',
    action: 'Switch the lights',
    meta: 'Crestron programmer and designer, Lleida, November 2025 to May 2026.',
  },
  {
    id: 'trophy', name: 'Trophies', at: [0.39, 0.08, -0.5], tall: [-0.2, -0.14, -0.3],
    title: 'Trophies for LleidaHack',
    body: 'I modelled the 3D-printed trophies for LleidaHack ’26, from the first shape to print-ready files. I’m a designer and member of LleidaHACK, where I also gave welcome talks to first-year students.',
    meta: 'LleidaHACK, February 2026 to present. This trophy was drawn for this page.',
  },
];
