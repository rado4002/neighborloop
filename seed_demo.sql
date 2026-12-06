-- Extra fictional records for the presentation workspace.
INSERT INTO activities VALUES
  ('demo-garden', 'gardening', '🌱', 'Campus Garden Hour', 'Saturday, 10:30 · Student garden',
   'Mei and the garden club are planting herbs. Gloves and tools are available to borrow.', 1),
  ('demo-language', 'languages', '💬', 'Language Exchange Café', 'Wednesday, 16:00 · International student lounge',
   'Sofía and Jun host small conversation groups. Pick a prompt or bring a topic of your own.', 1),
  ('demo-repair', 'repair', '🔧', 'Bike Repair Pop-up', 'Saturday, 14:00 · Makerspace courtyard',
   'Omar and the cycling club share tips on fixing a flat and checking your brakes. Bring a bike if you have one.', 1),
  ('demo-sketch', 'art', '✏️', 'Sketchbook Walk', 'Sunday, 11:00 · Library steps',
   'Leila leads a short campus walk with stops for sketching. Bring paper and whatever pen or pencil you have.', 1),
  ('demo-writing', 'writing', '📝', 'Quiet Writing Hour', 'Tuesday, 17:00 · Library group room',
   'Noah sets up two short writing sprints and a break. Bring an essay, a journal, or work you have been putting off.', 1),
  ('demo-photo', 'photography', '📷', 'Phone Photography Walk', 'Friday, 16:30 · East gate',
   'Rina shares simple ways to frame photos around campus. A phone is all you need.', 1),
  ('demo-books', 'books', '📚', 'Campus Book Swap', 'Monday, 12:15 · Student union atrium',
   'Mateo and Sara are putting out a swap table. Browse the books or bring one you are ready to pass on.', 1),
  ('demo-rehearsal', 'music', '🎵', 'Acoustic Jam', 'Thursday, 19:00 · Arts common room',
   'Nadia welcomes beginners to play a song, try a few chords, or listen.', 1),
  ('demo-robotics', 'technology', '🤖', 'Robotics Club Open Bench', 'Wednesday, 18:00 · Engineering makerspace',
   'Iris and Theo demonstrate a small rolling robot. Drop in to see how its sensors work.', 1),
  ('demo-study', 'study', '🍵', 'Study Break Tea Table', 'Friday, 15:00 · Courtyard café',
   'Anika is hosting an informal break between classes. Stop by for tea and a chat about what you are learning.', 1)
ON CONFLICT(id) DO NOTHING;

INSERT INTO campus_posts VALUES
  ('demo-campus-map', 'idea', '🗺️', 'Build a Campus Map Together', 'Looking for teammates · No date set',
   'Sofía wants to map quiet places to study. She is looking for students to suggest spots or help sketch a simple map.'),
  ('demo-repair-ideas', 'idea', '💡', 'Start a Repair Café', 'Looking for volunteers · No venue confirmed',
   'Omar is exploring a drop-in session for repairing small household items. A host and space are still needed.'),
  ('demo-lawn-walk', 'recent', '📷', 'Library Lawn Photo Walk', 'Recent recap · Library lawn',
   'Rina’s group swapped ideas about framing and light. The short walk is over, and the group has shared tips for next time.'),
  ('demo-herb-recap', 'recent', '🌿', 'First Herb Bed Planted', 'Recent recap · Student garden',
   'Mei and the garden club planted basil and mint and shared a watering schedule at their last gathering.')
ON CONFLICT(id) DO NOTHING;

INSERT INTO contributions VALUES
  ('demo-jia', 1, 'python', 'Jia', 'Browser-based Python setup',
   'Jia has shared a setup guide for trying Python in a browser without installing software.', 'campus', 1, 0, NULL),
  ('demo-maya', 1, 'python', 'Maya', 'Beginner Python practice sheet',
   'Maya has shared three short Python exercises with worked examples and discussion prompts.', 'campus', 1, 0, NULL),
  ('demo-farah', 1, 'python', 'Farah', 'Laptop loan guidance',
   'Farah has published the library process for requesting a laptop loan. Stock and approval need to be checked with the library.', 'campus', 1, 0, NULL),
  ('demo-eleni', 1, 'python', 'Eleni', 'Workshop accessibility checklist',
   'Eleni has shared a checklist for readable code examples, breaks, and ways to participate in a beginner workshop.', 'campus', 1, 0, NULL)
ON CONFLICT(id) DO NOTHING;
