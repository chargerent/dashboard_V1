export function AddedCardFields({fields, language, defaultLanguage}) {
  return Object.entries(fields || {}).map(([key, field]) => {
    const copy=field.locales[language] ?? field.locales[defaultLanguage] ?? '';
    return <span key={key} className="ms-card-extra-field" style={{left:`calc(var(--ms-preview-pixel) * ${field.x})`,top:`calc(var(--ms-preview-pixel) * ${field.y})`,fontSize:`calc(var(--ms-preview-pixel) * ${field.fontSize ?? 18})`,fontWeight:field.style==='bold'?'bold':'normal',fontStyle:field.style==='italic'?'italic':'normal'}}>{copy}</span>;
  });
}
