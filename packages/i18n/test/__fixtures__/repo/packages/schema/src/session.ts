const msg = (id: string, message: string) => ({ id, message });

export const session = {
  title: msg("field.session.title.label", "Title"),
  status: msg("enum.SessionStatus.draft", "Draft"),
};
