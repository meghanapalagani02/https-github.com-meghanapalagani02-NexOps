// ?capture — used when recording: images load eagerly and shaders keep fixed resolution.
export const CAPTURE =
  typeof location !== 'undefined' && new URLSearchParams(location.search).has('capture')
