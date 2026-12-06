'use strict';
(async () => {
  try {
    const response = await fetch('/events.json', { cache: 'no-store' });
    if (!response.ok) return;
    const data = await response.json();
    const events = Array.isArray(data.events) ? data.events.filter((event) => event.confirmed === true) : [];
    if (!events.length) return;
    const section = document.createElement('section');
    section.className = 'waiting-for';
    const heading = document.createElement('h2');
    heading.textContent = 'Confirmed Bingo nights';
    section.append(heading);
    const list = document.createElement('ul');
    for (const event of events) {
      const item = document.createElement('li');
      const date = new Date(`${event.date}T12:00:00Z`);
      const dateLabel = Number.isNaN(date.valueOf()) ? event.date : date.toLocaleDateString('en-GB', { weekday: 'long', day: 'numeric', month: 'long', year: 'numeric', timeZone: 'UTC' });
      const title = document.createElement('strong');
      title.textContent = event.title;
      const details = document.createElement('p');
      details.textContent = `${dateLabel} · ${event.start}${event.end ? `–${event.end}` : ''} · ${event.venue}`;
      item.append(title, details);
      if (event.details) { const more = document.createElement('p'); more.textContent = event.details; item.append(more); }
      list.append(item);
    }
    section.append(list);
    document.querySelector('.calendar-heading').after(section);
    document.querySelector('.empty-calendar')?.remove();
  } catch { /* Keep the published holding page if the event file is unavailable. */ }
})();
