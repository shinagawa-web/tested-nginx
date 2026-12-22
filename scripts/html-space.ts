const spaceBetweenTags = /(<(pre|textarea)\b[^>]*>[\s\S]*?<\/\2\s*)(?=>)|>[ \t\n\f\r]+(?=<)/gi

export const removeSpaceBetweenTags = (html: string) => html.replace(spaceBetweenTags, (_match, kept?: string) => kept ?? '>')
