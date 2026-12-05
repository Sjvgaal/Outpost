import { expect, test } from './fixtures';

// Invented players only.
const PGN = `[Event "Club 2025"]
[Date "2025.10.04"]
[Round "1"]
[White "Me Myself"]
[Black "Rival One"]
[WhiteElo "1850"]
[BlackElo "1800"]
[Result "1-0"]

1. d4 Nf6 2. Nf3 g6 3. g3 Bg7 4. Bg2 O-O 5. O-O d6 1-0

[Event "Club 2025"]
[Date "2025.10.11"]
[Round "2"]
[White "Me Myself"]
[Black "Rival Two"]
[WhiteElo "1850"]
[BlackElo "1900"]
[Result "1/2-1/2"]

1. Nf3 d5 2. g3 Nf6 3. Bg2 e6 4. O-O Be7 5. d4 O-O 6. c4 dxc4 1/2-1/2

[Event "Club 2025"]
[Date "2025.10.18"]
[Round "3"]
[White "Rival Three"]
[Black "Me Myself"]
[WhiteElo "2000"]
[BlackElo "1850"]
[Result "1-0"]

1. e4 c6 2. d4 d5 3. e5 Bf5 4. Nf3 e6 1-0
`;

test.beforeEach(({ page }) => {
  page.on('dialog', (d) => void d.accept());
});

test('My games: scores per colour and opening, over-the-board events, games entered by hand', async ({ page }) => {
  test.setTimeout(60_000);
  await page.goto('/#/games');
  await expect(page.getByTestId('games-empty')).toBeVisible();

  // Tournament games from a PGN, as over-the-board games (the default).
  await page.getByTestId('import-pgn-games').click();
  await page.getByTestId('pgn-games-text').fill(PGN);
  await expect(page.getByTestId('pgn-games-me')).toHaveValue('Me Myself');
  await expect(page.getByTestId('pgn-games-otb')).toBeChecked();
  await page.getByTestId('pgn-games-import').click();
  await expect(page.getByTestId('games-empty')).toHaveCount(0);

  // How you score: +1 =1 as White (75%), −1 as Black.
  await expect(page.getByTestId('score-white')).toContainText('75%');
  await expect(page.getByTestId('score-white')).toContainText('2 games · +1 =1 −0');
  await expect(page.getByTestId('score-black')).toContainText('0%');

  // 1.d4 / 1.Nf3 games are named by Black's setup; 1.e4 by the book name.
  const white = page.getByTestId('openings-white');
  await expect(white.getByTestId('opening-family')).toHaveCount(2);
  await expect(white).toContainText("King's Indian Defense");
  await expect(white).toContainText("Queen's Gambit Declined");
  await expect(page.getByTestId('openings-black')).toContainText('Caro-Kann Defense');
  await white.locator('[data-family="Queen\'s Gambit Declined"]').click();
  await white.locator('[data-variation="Catalan"]').click();
  await expect(page.getByTestId('opening-filter')).toContainText("Queen's Gambit Declined: Catalan");
  await expect(page.getByTestId('game-row')).toHaveCount(1);
  await expect(page.getByTestId('game-row')).toContainText('Rival Two (1900)');
  await page.getByTestId('opening-filter').click();
  await expect(page.getByTestId('game-row')).toHaveCount(3);

  // The event, with your score and performance: (1800 + 1900 + 2000 + 400 × 0) / 3.
  const club = page.locator('[data-testid="otb-event"][data-event="Club 2025"]');
  await expect(club.getByTestId('otb-score')).toHaveText('1½ / 3');
  await expect(club).toContainText('performance 1900');
  await club.getByRole('button').first().click();
  await expect(club.getByTestId('otb-game')).toHaveCount(3);

  // Online only: these games don't count, and the OTB section is hidden.
  await page.getByTestId('source-online').click();
  await expect(page.getByTestId('score-all')).toContainText('No games');
  await expect(page.getByTestId('otb')).toHaveCount(0);
  await page.getByTestId('source-all').click();

  // A game entered by hand: typed moves, a new event.
  await page.getByTestId('add-otb-game').click();
  const dialog = page.getByTestId('otb-dialog');
  await expect(dialog.getByTestId('otb-next')).toBeDisabled();
  await dialog.getByTestId('otb-typed').fill('1. e4 c5 2. Nf3 d6');
  await dialog.getByTestId('otb-use-typed').click();
  await expect(dialog.getByTestId('otb-line')).toHaveText('1. e4 c5 2. Nf3 d6');
  // Step 2: the details.
  await dialog.getByTestId('otb-next').click();
  await expect(dialog.getByTestId('otb-summary')).toContainText('4 moves: 1. e4 c5 2. Nf3 d6');
  await expect(dialog.getByTestId('otb-me')).toHaveValue('Me Myself');
  await dialog.getByTestId('otb-color').selectOption('black');
  await dialog.getByTestId('otb-opponent').fill('Hand Entered');
  await dialog.getByTestId('otb-opp-rating').fill('1700');
  await dialog.getByTestId('otb-result').selectOption('draw');
  await dialog.getByTestId('otb-event').fill('Open 2026');
  await dialog.getByTestId('otb-round').fill('1');
  await dialog.getByTestId('otb-save').click();
  const open = page.locator('[data-testid="otb-event"][data-event="Open 2026"]');
  await expect(open.getByTestId('otb-score')).toHaveText('½ / 1');
  await expect(page.getByTestId('openings-black')).toContainText('Sicilian Defense');
  await expect(page.getByTestId('game-row')).toHaveCount(4);

  // Entered by mistake: remove it again.
  await open.getByRole('button').first().click();
  await open.getByTestId('remove-game').click();
  await expect(open).toHaveCount(0);
  await expect(page.getByTestId('game-row')).toHaveCount(3);

  // The accounts are in Settings; the OTB switch is there too.
  await page.getByTestId('manage-accounts').click();
  const card = page.locator('[data-testid="account"][data-site="pgn"]');
  await expect(card.getByTestId('account-status')).toContainText('3 games');
  await expect(card.getByTestId('account-otb')).toBeChecked();
});
