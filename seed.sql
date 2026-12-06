INSERT OR IGNORE INTO activities VALUES
  ('python-circle', 'python', '🐍', 'Python Study Circle', 'Thursday, 18:00 · Campus learning room',
   'Try Python basics with other students. You can come alone; a host will greet newcomers.', 1),
  ('board-games', 'games', '🎲', 'Board Games + Tea', 'Friday, 17:30 · Student lounge',
   'Learn an easy game and meet people without a formal introduction.', 1),
  ('unpublished-session', 'python', '', 'Unpublished session', '', '', 0);

INSERT OR IGNORE INTO contributions VALUES
  ('patrick', 1, 'python', 'Patrick', 'Beginner Python help', 'Patrick has published an offer to help beginners learn Python.', 'campus', 1, 0, NULL),
  ('daniel', 1, 'python', 'Daniel', 'Club room requests', 'Daniel’s club has published a pathway for requesting a room for student activities.', 'campus', 1, 0, NULL),
  ('irrelevant', 1, 'games', 'Games club', 'Learn board games', 'The club offers help learning board games.', 'campus', 1, 0, NULL),
  ('incomplete', 1, 'python', 'Sample publisher', 'Incomplete contribution', '', 'campus', 1, 0, NULL),
  ('private', 1, 'python', 'Sample publisher', 'Restricted contribution', 'Restricted synthetic text.', 'restricted', 1, 0, NULL),
  ('unpublished', 1, 'python', 'Sample publisher', 'Unpublished offer', 'Unpublished synthetic text.', 'campus', 0, 0, NULL),
  ('withdrawn', 1, 'python', 'Sample publisher', 'Withdrawn offer', 'Withdrawn synthetic text.', 'campus', 1, 1, NULL),
  ('expired', 1, 'python', 'Sample publisher', 'Expired offer', 'Expired synthetic text.', 'campus', 1, 0, '2000-01-01T00:00:00Z');
