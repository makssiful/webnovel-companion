import { expect, test } from '@playwright/test';

test.describe('Webnovel Companion Desktop Web E2E', () => {
  test('full 9-step primary workflow, two novels, spoiler rewind/advance, archiving, cross-client reload, and account isolation', async ({
    page,
  }) => {
    // 1. Sign in via platform magic-link redirect (test mail catcher)
    await page.goto('/');
    await expect(page.getByText('Webnovel Companion')).toBeVisible();
    await page.getByTestId('sign-in-email-input').fill('reader1@example.com');
    await page.getByTestId('sign-in-send-link').click();
    await expect(page.getByTestId('test-mail-catcher')).toBeVisible();
    await page.getByTestId('test-open-magic-link').click();
    await expect(page.getByText('Your Reading Library')).toBeVisible();

    // Add first webnovel
    await page.getByTestId('library-add-novel').click();
    await page.getByTestId('novel-title-input').fill('Lord of the Mysteries');
    await page.getByTestId('novel-author-input').fill('Cuttlefish');
    await page.getByTestId('novel-source-url-input').fill('https://example.com/lotm');
    await page.getByTestId('novel-chapter-input').fill('5');
    await page.getByTestId('novel-form-submit').click();
    await expect(page.getByText('Lord of the Mysteries')).toBeVisible();

    // Add second webnovel (verifying independent maintenance of >= 2 novels)
    await page.getByTestId('library-add-novel').click();
    await page.getByTestId('novel-title-input').fill('Shadow Slave');
    await page.getByTestId('novel-chapter-input').fill('12');
    await page.getByTestId('novel-form-submit').click();
    await expect(page.getByText('Shadow Slave')).toBeVisible();

    // Open first novel
    await page.getByText('Lord of the Mysteries').first().click();
    await expect(page.getByText('Current Reading Progress')).toBeVisible();

    // 2. Add an entry manually at Chapter 5
    await page.getByTestId('novel-add-entry-btn').click();
    await page.getByTestId('entry-name-input').fill('Klein Moretti');
    await page.getByTestId('entry-aliases-input').fill('Zhou Mingrui');
    await page.getByTestId('entry-summary-input').fill('History graduate in Tingen City.');
    await page.getByTestId('entry-details-input').fill('Woke up in Backlund-era Tingen.');
    await page.getByTestId('entry-form-submit').click();
    await expect(page.getByTestId('entry-detail-name')).toHaveText('Klein Moretti');

    // Return to novel dashboard and advance progress to Chapter 10
    await page.goBack();
    await page.getByTestId('progress-chapter-input').fill('10');
    await page.getByTestId('progress-apply').click();
    await expect(page.getByText('Entries beyond Chapter 10 stay hidden')).toBeVisible();

    // 3. Paste a Chapter 10 excerpt and receive deterministic fixture-backed AI suggestions
    await page.getByTestId('novel-paste-excerpt-btn').click();
    await page.getByTestId('excerpt-chapter-input').fill('10');
    await page
      .getByTestId('excerpt-text-input')
      .fill(
        'Klein Moretti met Dunn Smith at Blackthorn Security Company. Captain Dunn explained the Silver Charm ritual.'
      );
    await page.getByTestId('excerpt-generate-btn').click();

    await expect(page.getByText(/Review Proposed Changes/)).toBeVisible();

    // 4. Edit one suggestion, reject another, accept remaining, and save atomically
    const rejectButtons = page.locator('[data-testid^="review-reject-create-"]');
    const createCount = await rejectButtons.count();
    expect(createCount).toBeGreaterThanOrEqual(2);
    // Reject the last created draft
    await rejectButtons.last().click();

    // Edit the summary on the Klein update suggestion
    const updateSummary = page.locator('[data-testid^="review-summary-update-"]').first();
    await updateSummary.fill('Met Dunn Smith at Blackthorn Security Company in Ch 10.');

    await page.getByTestId('review-save-accepted').click();
    await expect(
      page.getByTestId('novel-visible-count').filter({ visible: true })
    ).toContainText('Glossary Entries (3)');

    // Verify accepted AI update & exact citation on Klein Moretti's entry page
    await page
      .locator('[data-testid^="entry-card-"]', { hasText: 'Klein Moretti' })
      .filter({ visible: true })
      .first()
      .click();
    await expect(
      page.getByTestId('entry-detail-summary').filter({ visible: true })
    ).toContainText('Met Dunn Smith at Blackthorn Security Company in Ch 10.');
    await expect(
      page.getByTestId('entry-source-quote').filter({ visible: true })
    ).toContainText('Klein Moretti met Dunn Smith at Blackthorn Security Company.');

    // Capture newly created Dunn Smith direct URL for spoiler-leak test later
    const dunnLink = page
      .locator('[data-testid^="related-link-"]', { hasText: 'Dunn Smith' })
      .filter({ visible: true })
      .first();
    await expect(dunnLink).toBeVisible();
    await dunnLink.click();
    await expect(
      page.getByTestId('entry-detail-name').filter({ visible: true })
    ).toHaveText('Dunn Smith');
    const dunnUrl = page.url();

    // 5. Search within one novel and across the library
    await page.goto('/');
    await page.getByTestId('library-search-input').filter({ visible: true }).fill('Dunn');
    await expect(
      page.getByTestId('library-search-count').filter({ visible: true })
    ).toContainText('3 visible results');

    // Open Lord of the Mysteries and search within novel
    await page
      .locator('[data-testid^="open-novel-"]', { hasText: 'Lord of the Mysteries' })
      .filter({ visible: true })
      .first()
      .click();
    await page.getByTestId('novel-search-input').filter({ visible: true }).fill('Zhou Mingrui');
    await expect(
      page.locator('[data-testid^="entry-card-"]', { hasText: 'Klein Moretti' }).filter({ visible: true })
    ).toBeVisible();
    await page.getByTestId('novel-search-input').filter({ visible: true }).fill('');

    // 6. Move progress backward to Chapter 6 -> Chapter 10 content must disappear everywhere!
    await page.getByTestId('progress-chapter-input').filter({ visible: true }).fill('6');
    await page.getByTestId('progress-apply').filter({ visible: true }).click();
    await expect(
      page.getByTestId('novel-visible-count').filter({ visible: true })
    ).toHaveText('Glossary Entries (1)');
    await expect(
      page.locator('[data-testid^="entry-card-"]', { hasText: 'Dunn Smith' }).filter({ visible: true })
    ).toHaveCount(0);

    // Direct URL to Chapter 10 entry must return generic not-found (no spoiler leak)
    await page.goto(dunnUrl);
    await expect(page.getByText('Entry not found')).toBeVisible();

    // Library search must also hide Dunn Smith at Ch. 6
    await page.goto('/');
    await page.getByTestId('library-search-input').filter({ visible: true }).fill('Dunn');
    await expect(
      page.getByTestId('library-search-count').filter({ visible: true })
    ).toContainText('0 visible results');

    // 7. Move progress forward to Chapter 10 -> preserved revisions reappear!
    await page
      .locator('[data-testid^="open-novel-"]', { hasText: 'Lord of the Mysteries' })
      .filter({ visible: true })
      .first()
      .click();
    await page.getByTestId('progress-chapter-input').filter({ visible: true }).fill('10');
    await page.getByTestId('progress-apply').filter({ visible: true }).click();
    await expect(
      page.getByText('Dunn Smith', { exact: true }).filter({ visible: true }).first()
    ).toBeVisible();

    // 8. Archive Dunn Smith and confirm it disappears everywhere
    await page
      .getByText('Dunn Smith', { exact: true })
      .filter({ visible: true })
      .first()
      .click();
    await page.getByTestId('entry-archive-btn').filter({ visible: true }).click();
    await page.getByTestId('confirm-dialog-submit').filter({ visible: true }).click();
    await expect(
      page.getByTestId('novel-visible-count').filter({ visible: true })
    ).toHaveText('Glossary Entries (2)');
    await expect(
      page.getByText('Dunn Smith', { exact: true }).filter({ visible: true })
    ).toHaveCount(0);

    // 9. Reload (simulating reopening account on another client) -> synchronized data persists
    await page.reload();
    await expect(
      page.locator('[data-testid^="entry-card-"]', { hasText: 'Klein Moretti' }).filter({ visible: true })
    ).toBeVisible();

    // Account isolation: sign out and sign in as a second account via 6-digit OTP fallback
    await page.goto('/');
    await page.getByTestId('library-sign-out').click();
    await expect(page.getByTestId('sign-in-email-input')).toBeVisible();

    await page.getByTestId('sign-in-email-input').fill('reader2@example.com');
    await page.getByTestId('sign-in-send-link').click();
    await page.getByTestId('sign-in-otp-input').fill('482910');
    await page.getByTestId('sign-in-verify-otp').click();

    await expect(page.getByText('Your Reading Library')).toBeVisible();
    await expect(page.getByText('Webnovels (0)')).toBeVisible();
    await expect(page.getByText('Lord of the Mysteries')).toHaveCount(0);
  });
});
