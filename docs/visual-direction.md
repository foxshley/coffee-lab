# Coffee Lab visual direction

## Design principles

- Make the 3D equipment the focus. Show the full brewer and server during
  setup. Move to overhead and close-up views during pours and drawdown.
  Keep manual camera controls and a reduced-motion option.
- Use a visible charcoal-to-black radial gradient. Dark tones should occupy
  most of the screen. Keep text and material highlights bright and coffee
  naturally colored.
- Use one compact floating control bar rather than a grid of cards. Align
  labels and values, use consistent spacing and rounded corners. On desktop,
  place the recipe name, four editable values and Start above secondary
  controls. On phones, stack them. Put less common controls in drawers.
- Use broad, neutral light and soft contact shadows. Glass should look clear,
  not like gray plastic. Keep the server visible and equipment shapes distinct.
  Original procedural meshes use an illustrative five-centimetre scene unit. The models are approximate, not manufacturer measurements.
- Use locally bundled Geist Sans with tabular numerals. Maintain legible text,
  visible keyboard focus and clear error and disabled states.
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
