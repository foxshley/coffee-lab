# Coffee Lab visual direction

## Design principles

- Make the 3D equipment the focus. Show the full brewer and server during
  setup. Move to overhead and close-up views during pours and drawdown.
  Keep manual camera controls and a reduced-motion option.
- Use a visible charcoal-to-black radial gradient. Dark tones should occupy
  most of the screen. Keep text and material highlights bright and coffee
  naturally colored.
- Use one compact floating control bar rather than a grid of cards. Align
  labels and values, and keep the main action visually distinct. On desktop,
  place the recipe name, four editable values and the simulation action in one
  row. On phones, stack them. Use a narrow contextual inspector on desktop and
  a titled sheet on phones. Equipment and the pour schedule have separate
  inspectors, so changes do not obscure the primary brewing controls.
- Use broad, neutral light and soft contact shadows. Glass should look clear,
  not like gray plastic. Keep the server visible and equipment shapes distinct.
  Original procedural meshes use an illustrative five-centimetre scene unit. The models are approximate, not manufacturer measurements.
- Use locally bundled Geist Sans with tabular numerals. Keep the same
  Studio, Recipes and Timer navigation across views. Use tonal surfaces for
  secondary controls and an off-white fill for the primary action. Keep
  labels readable, focus visible and touch targets large enough.
- The notebook puts recipes before utilities. The timer emphasizes elapsed
  time, the current pour and the upcoming schedule.
- Visual changes must preserve recipe validation, templates, saved revisions,
  the water model, the real timer, accessibility and access restrictions.

## References

- [Nielsen Norman Group: visual design principles](https://www.nngroup.com/articles/principles-visual-design/) (scale, hierarchy, balance, contrast, Gestalt grouping).
- [Material Design 3: elevation](https://m3.material.io/styles/elevation/applying-elevation) (tonal separation, shadows and meaningful layering).
- [Linear: redesigning the UI](https://linear.app/now/how-we-redesigned-the-linear-ui) (a cohesive system with reduced visual noise).
- [Apple Human Interface Guidelines: materials](https://developer.apple.com/design/human-interface-guidelines/materials) (controls above content without obscuring it) and [motion](https://developer.apple.com/design/human-interface-guidelines/motion) (purposeful transitions).
- [Geist typography](https://vercel.com/geist/typography) and [WCAG 2.2](https://www.w3.org/TR/WCAG22/) (clear numeric rhythm, legibility, and accessible controls).
- [Blender: lighting](https://docs.blender.org/manual/en/latest/render/lights/light_object.html) (larger emitting areas give softer highlights and shadows).

## Visual acceptance criteria

- Inspect actual app at desktop 1280×850 and portrait 390×844, including idle and replay, rather than judging CSS colors or a generated image alone. The equipment must be distinguishable and complete above the collapsed dock. The gradient should remain visible without making most of the background bright. Controls should leave the equipment unobstructed.
- Test editable values, switching dripper and server, opening all secondary editors, validation, templates and camera controls. Inspect readability of read-only and save states and ensure keyboard focus and reduced-motion experience still work.
- Check frame rate on actual devices. The appearance is approximate. Do not claim measured optical or geometric accuracy.
