// Phase 1 realm tests. They exercise the internal helpers with explicit
// caller addresses (crossing wrappers pass cur.Previous().Address() instead).
// Tests mutate realm state directly to stand in for Phase 3 funding/opening
// (setting StatusOpen) until those operations exist. Deadlines are block
// heights; the test machine's height is near zero, so 2000000 is safely in
// the future.
package bountyrail

import "testing"

var (
	owner    = address("g1ownerxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxx")
	reviewer = address("g1reviewerxxxxxxxxxxxxxxxxxxxxxxxxxxxxxx")
	dev      = address("g1devxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxx")
	other    = address("g1otherxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxx")
)

const futureHeight = 2000000

func resetState() {
	bounties = nil
	submissions = nil
	profiles = nil
}

func mustCreate(t *testing.T, caller address) int {
	id, err := createBounty(caller, "Fix docs", "Fix the README", "Gno,Docs", 1000000, futureHeight, "README renders", reviewer)
	if err != nil {
		t.Fatalf("createBounty failed: %v", err)
	}
	return id
}

func openBounty(t *testing.T, id int) {
	b, err := findBounty(id)
	if err != nil {
		t.Fatalf("findBounty failed: %v", err)
	}
	b.Status = StatusOpen // stands in for Phase 3 funding + opening
}

func TestCreateAndGet(t *testing.T) {
	resetState()
	id := mustCreate(t, owner)
	if id != 1 {
		t.Fatalf("expected first bounty ID 1, got %d", id)
	}
	b := GetBounty(id)
	if b.Status != StatusDraft {
		t.Fatalf("expected Draft, got %s", b.Status)
	}
	if b.Owner != owner || b.Reviewer != reviewer {
		t.Fatalf("owner/reviewer mismatch: %s / %s", b.Owner, b.Reviewer)
	}
	if b.Budget != 1000000 {
		t.Fatalf("expected budget 1000000, got %d", b.Budget)
	}
	if GetBountyCount() != 1 {
		t.Fatalf("expected 1 bounty, got %d", GetBountyCount())
	}
}

func TestCreateValidation(t *testing.T) {
	resetState()
	if _, err := createBounty(owner, "", "d", "Gno", 100, futureHeight, "c", reviewer); err != errEmptyTitle {
		t.Fatalf("empty title: expected errEmptyTitle, got %v", err)
	}
	if _, err := createBounty(owner, "t", "d", "Gno", 0, futureHeight, "c", reviewer); err != errBadBudget {
		t.Fatalf("zero budget: expected errBadBudget, got %v", err)
	}
	if _, err := createBounty(owner, "t", "d", "Gno", 100, 0, "c", reviewer); err != errBadDeadline {
		t.Fatalf("past deadline: expected errBadDeadline, got %v", err)
	}
	if _, err := createBounty(owner, "t", "d", "Gno", 100, futureHeight, "c", ""); err != errNoReviewer {
		t.Fatalf("no reviewer: expected errNoReviewer, got %v", err)
	}
}

func TestNonOwnerCannotUpdateOrClose(t *testing.T) {
	resetState()
	id := mustCreate(t, owner)
	if err := updateBounty(other, id, "x", "d", "Gno", "c", futureHeight); err != errNotOwner {
		t.Fatalf("non-owner update: expected errNotOwner, got %v", err)
	}
	if err := closeBounty(other, id); err != errNotOwner {
		t.Fatalf("non-owner close: expected errNotOwner, got %v", err)
	}
}

func TestOwnerUpdateBeforeWorkBegins(t *testing.T) {
	resetState()
	id := mustCreate(t, owner)
	if err := updateBounty(owner, id, "Fix docs v2", "d2", "Gno", "c2", futureHeight+1); err != nil {
		t.Fatalf("owner update failed: %v", err)
	}
	if b := GetBounty(id); b.Title != "Fix docs v2" {
		t.Fatalf("title not updated: %s", b.Title)
	}
	// Once a submission exists, updates are refused.
	openBounty(t, id)
	if _, err := submitContribution(dev, id, "bafyexample", "https://example.com/pr/1"); err != nil {
		t.Fatalf("submit failed: %v", err)
	}
	if err := updateBounty(owner, id, "x", "d", "Gno", "c", futureHeight); err != errWorkBegun {
		t.Fatalf("update after work began: expected errWorkBegun, got %v", err)
	}
}

func TestSubmitRequiresOpenBounty(t *testing.T) {
	resetState()
	id := mustCreate(t, owner) // still Draft
	if _, err := submitContribution(dev, id, "hash", "ref"); err != errNotOpen {
		t.Fatalf("submit to Draft: expected errNotOpen, got %v", err)
	}
}

func TestSubmitRequiresEvidence(t *testing.T) {
	resetState()
	id := mustCreate(t, owner)
	openBounty(t, id)
	if _, err := submitContribution(dev, id, "", ""); err != errNoEvidence {
		t.Fatalf("empty evidence: expected errNoEvidence, got %v", err)
	}
}

func TestApproveRejectAuthorization(t *testing.T) {
	resetState()
	id := mustCreate(t, owner)
	openBounty(t, id)
	sid, err := submitContribution(dev, id, "bafyexample", "https://example.com/pr/1")
	if err != nil {
		t.Fatalf("submit failed: %v", err)
	}
	if err := approveContribution(other, sid); err != errNotReviewer {
		t.Fatalf("approve by non-reviewer: expected errNotReviewer, got %v", err)
	}
	if err := rejectContribution(other, sid, "no"); err != errNotReviewer {
		t.Fatalf("reject by non-reviewer: expected errNotReviewer, got %v", err)
	}
	// Reviewer approves; bounty moves to Approved, submission to approved.
	if err := approveContribution(reviewer, sid); err != nil {
		t.Fatalf("reviewer approve failed: %v", err)
	}
	if s := GetSubmission(sid); s.Status != SubApproved {
		t.Fatalf("expected submission approved, got %s", s.Status)
	}
	if b := GetBounty(id); b.Status != StatusApproved {
		t.Fatalf("expected bounty approved, got %s", b.Status)
	}
	// A second approval of the same submission is refused.
	if err := approveContribution(reviewer, sid); err != errBadStatus {
		t.Fatalf("double approve: expected errBadStatus, got %v", err)
	}
}

func TestRejectDoesNotPayOrClose(t *testing.T) {
	resetState()
	id := mustCreate(t, owner)
	openBounty(t, id)
	sid, err := submitContribution(dev, id, "bafyexample", "https://example.com/pr/1")
	if err != nil {
		t.Fatalf("submit failed: %v", err)
	}
	if err := rejectContribution(reviewer, sid, "does not meet criteria"); err != nil {
		t.Fatalf("reviewer reject failed: %v", err)
	}
	s := GetSubmission(sid)
	if s.Status != SubRejected || s.Reason != "does not meet criteria" {
		t.Fatalf("rejection not recorded: %+v", s)
	}
	// Bounty stays open for other submissions; nothing is paid.
	if b := GetBounty(id); b.Status != StatusSubmitted {
		t.Fatalf("expected bounty still Submitted, got %s", b.Status)
	}
}

func TestCloseBlockedByPendingSubmission(t *testing.T) {
	resetState()
	id := mustCreate(t, owner)
	openBounty(t, id)
	if _, err := submitContribution(dev, id, "hash", "ref"); err != nil {
		t.Fatalf("submit failed: %v", err)
	}
	if err := closeBounty(owner, id); err != errPendingSubmission {
		t.Fatalf("close with pending submission: expected errPendingSubmission, got %v", err)
	}
}

func TestDeveloperProfile(t *testing.T) {
	resetState()
	// Unknown address: zero record, not an error.
	p := GetDeveloperProfile(dev)
	if p.Completed != 0 || p.TotalEarned != 0 || p.Submissions != 0 {
		t.Fatalf("expected zero profile, got %+v", p)
	}
	id := mustCreate(t, owner)
	openBounty(t, id)
	if _, err := submitContribution(dev, id, "hash", "ref"); err != nil {
		t.Fatalf("submit failed: %v", err)
	}
	p = GetDeveloperProfile(dev)
	if p.Submissions != 1 {
		t.Fatalf("expected 1 submission in profile, got %d", p.Submissions)
	}
	if p.Completed != 0 {
		t.Fatalf("submission alone must not count as completed work")
	}
}
