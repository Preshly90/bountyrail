// Package bountyrail is the BountyRail contribution marketplace realm.
//
// Phase 1 skeleton: state types and the full operation surface from the
// blueprint (§7) with authorization and state-transition validation.
// Funding verification, escrow accounting and one-time settlement land in
// Phase 3; submission review logic lands in Phase 4; the Contribution
// Passport settles in Phase 5; disputes in Phase 6.
//
// Caller identity follows current Gno convention: crossing functions read
// the caller from cur.Previous().Address() (see docs/resources/
// effective-gno.md and gno-interrealm.md in the Gno repo). Time is block
// height: Gno v1.8.1 exposes no wall-clock API, so Deadline and CreatedAt
// are block heights (chain/runtime.ChainHeight).
//
// Deploy path note: local development uses gno.land/r/bountyrail/bountyrail.
// The testnet deployment will use the deployer's address namespace,
// gno.land/r/<g1-address>/bountyrail (see README).
package bountyrail

import (
	"strconv"
	"strings"

	"chain/runtime"
)

// ---------------------------------------------------------------------------
// Statuses
// ---------------------------------------------------------------------------

// BountyStatus is the lifecycle state of a bounty.
// Draft -> Funded -> Open -> Submitted -> Approved -> Paid (see blueprint §5).
// Closed and Disputed are terminal/locking states.
type BountyStatus string

const (
	StatusDraft     BountyStatus = "draft"
	StatusFunded    BountyStatus = "funded"
	StatusOpen      BountyStatus = "open"
	StatusSubmitted BountyStatus = "submitted"
	StatusApproved  BountyStatus = "approved"
	StatusPaid      BountyStatus = "paid"
	StatusClosed    BountyStatus = "closed"
	StatusDisputed  BountyStatus = "disputed"
)

// SubmissionStatus is the state of one developer's submission.
type SubmissionStatus string

const (
	SubPending  SubmissionStatus = "pending"
	SubApproved SubmissionStatus = "approved"
	SubRejected SubmissionStatus = "rejected"
	SubDisputed SubmissionStatus = "disputed"
)

// ---------------------------------------------------------------------------
// State types
// ---------------------------------------------------------------------------

// Bounty is a funded task published by a project owner.
type Bounty struct {
	ID           int
	Owner        address
	Reviewer     address
	Title        string
	Description  string
	Skills       string // comma-separated skills
	Budget       int64  // ugnot
	Deadline     int64  // block height by which work must be submitted
	Criteria     string
	Status       BountyStatus
	FundedAmount int64 // ugnot actually received; verified in Phase 3
	CreatedAt    int64 // block height at creation
}

// Submission is one developer's contribution to a bounty.
type Submission struct {
	ID           int
	BountyID     int
	Developer    address
	EvidenceHash string // content hash of the evidence (IPFS CID or sha256)
	EvidenceRef  string // human-readable evidence link/reference
	Status       SubmissionStatus
	Reason       string // reviewer reason for approve/reject
	CreatedAt    int64 // block height at submission
	DecidedAt    int64 // block height at decision
}

// DeveloperProfile is the Contribution Passport record for one developer.
// It is updated only after verified approval + settlement (Phase 5).
type DeveloperProfile struct {
	Address     address
	Completed   int   // bounties completed and settled
	TotalEarned int64 // ugnot earned from settled bounties
	Submissions int   // total submissions made
}

// ---------------------------------------------------------------------------
// Realm state
// ---------------------------------------------------------------------------

var bounties []*Bounty
var submissions []*Submission
var profiles []*DeveloperProfile

// ---------------------------------------------------------------------------
// Internal helpers (pure logic; crossing wrappers add the caller)
// ---------------------------------------------------------------------------

func findBounty(id int) (*Bounty, error) {
	for _, b := range bounties {
		if b.ID == id {
			return b, nil
		}
	}
	return nil, errBountyNotFound
}

func findSubmission(id int) (*Submission, error) {
	for _, s := range submissions {
		if s.ID == id {
			return s, nil
		}
	}
	return nil, errSubmissionNotFound
}

func findProfile(addr address) *DeveloperProfile {
	for _, p := range profiles {
		if p.Address == addr {
			return p
		}
	}
	return nil
}

func getOrCreateProfile(addr address) *DeveloperProfile {
	if p := findProfile(addr); p != nil {
		return p
	}
	p := &DeveloperProfile{Address: addr}
	profiles = append(profiles, p)
	return p
}

func hasPendingSubmission(bountyID int) bool {
	for _, s := range submissions {
		if s.BountyID == bountyID && s.Status == SubPending {
			return true
		}
	}
	return false
}

func createBounty(caller address, title, description, skills string, budget, deadline int64, criteria string, reviewer address) (int, error) {
	if strings.TrimSpace(title) == "" {
		return 0, errEmptyTitle
	}
	if len(title) > 200 || len(description) > 5000 || len(criteria) > 5000 {
		return 0, errInputTooLong
	}
	if budget <= 0 {
		return 0, errBadBudget
	}
	if deadline <= now() {
		return 0, errBadDeadline
	}
	if reviewer == "" {
		return 0, errNoReviewer
	}
	id := len(bounties) + 1
	b := &Bounty{
		ID:           id,
		Owner:        caller,
		Reviewer:     reviewer,
		Title:        title,
		Description:  description,
		Skills:       skills,
		Budget:       budget,
		Deadline:     deadline,
		Criteria:     criteria,
		Status:       StatusDraft,
		FundedAmount: 0,
		CreatedAt:    now(),
	}
	bounties = append(bounties, b)
	return id, nil
}

func updateBounty(caller address, id int, title, description, skills, criteria string, deadline int64) error {
	b, err := findBounty(id)
	if err != nil {
		return err
	}
	if b.Owner != caller {
		return errNotOwner
	}
	// Only before work begins: no submissions may exist yet. This check
	// comes first so the error names the real reason (work began) rather
	// than the resulting status.
	for _, s := range submissions {
		if s.BountyID == id {
			return errWorkBegun
		}
	}
	if b.Status != StatusDraft && b.Status != StatusFunded {
		return errBadStatus
	}
	if strings.TrimSpace(title) == "" {
		return errEmptyTitle
	}
	if len(title) > 200 || len(description) > 5000 || len(criteria) > 5000 {
		return errInputTooLong
	}
	if deadline <= now() {
		return errBadDeadline
	}
	b.Title = title
	b.Description = description
	b.Skills = skills
	b.Criteria = criteria
	b.Deadline = deadline
	return nil
}

func closeBounty(caller address, id int) error {
	b, err := findBounty(id)
	if err != nil {
		return err
	}
	if b.Owner != caller {
		return errNotOwner
	}
	if b.Status == StatusPaid || b.Status == StatusClosed {
		return errBadStatus
	}
	// Protect active submissions and escrow: refuse while one is pending.
	if hasPendingSubmission(id) {
		return errPendingSubmission
	}
	b.Status = StatusClosed
	return nil
}

func submitContribution(caller address, bountyID int, evidenceHash, evidenceRef string) (int, error) {
	b, err := findBounty(bountyID)
	if err != nil {
		return 0, err
	}
	if b.Status != StatusOpen && b.Status != StatusSubmitted {
		return 0, errNotOpen
	}
	if strings.TrimSpace(evidenceHash) == "" && strings.TrimSpace(evidenceRef) == "" {
		return 0, errNoEvidence
	}
	if len(evidenceHash) > 200 || len(evidenceRef) > 500 {
		return 0, errInputTooLong
	}
	id := len(submissions) + 1
	s := &Submission{
		ID:           id,
		BountyID:     bountyID,
		Developer:    caller,
		EvidenceHash: evidenceHash,
		EvidenceRef:  evidenceRef,
		Status:       SubPending,
		CreatedAt:    now(),
	}
	submissions = append(submissions, s)
	p := getOrCreateProfile(caller)
	p.Submissions++
	if b.Status == StatusOpen {
		b.Status = StatusSubmitted
	}
	return id, nil
}

func approveContribution(caller address, submissionID int) error {
	s, err := findSubmission(submissionID)
	if err != nil {
		return err
	}
	if s.Status != SubPending {
		return errBadStatus
	}
	b, err := findBounty(s.BountyID)
	if err != nil {
		return err
	}
	if b.Reviewer != caller {
		return errNotReviewer
	}
	if b.Status == StatusDisputed {
		return errDisputed
	}
	s.Status = SubApproved
	s.DecidedAt = now()
	b.Status = StatusApproved
	// Settlement (escrow release) happens in Phase 3 via ReleaseReward;
	// approval alone never pays.
	return nil
}

func rejectContribution(caller address, submissionID int, reason string) error {
	s, err := findSubmission(submissionID)
	if err != nil {
		return err
	}
	if s.Status != SubPending {
		return errBadStatus
	}
	b, err := findBounty(s.BountyID)
	if err != nil {
		return err
	}
	if b.Reviewer != caller {
		return errNotReviewer
	}
	if len(reason) > 1000 {
		return errInputTooLong
	}
	s.Status = SubRejected
	s.Reason = reason
	s.DecidedAt = now()
	// A rejection does not release escrow and does not close the bounty:
	// other submissions may still be reviewed, and a dispute may follow.
	return nil
}

// ---------------------------------------------------------------------------
// Crossing functions (transaction entry points)
// ---------------------------------------------------------------------------

// CreateBounty creates a bounty in Draft status. Funding (Phase 3) moves it
// to Funded, and opening it for work moves it to Open.
func CreateBounty(cur realm, title, description, skills string, budget, deadline int64, criteria string, reviewer address) int {
	id, err := createBounty(cur.Previous().Address(), title, description, skills, budget, deadline, criteria, reviewer)
	if err != nil {
		panic(err)
	}
	return id
}

// UpdateBounty lets only the owner edit permitted fields before work begins.
func UpdateBounty(cur realm, id int, title, description, skills, criteria string, deadline int64) {
	if err := updateBounty(cur.Previous().Address(), id, title, description, skills, criteria, deadline); err != nil {
		panic(err)
	}
}

// CloseBounty closes an open bounty. Refused while a submission is pending.
func CloseBounty(cur realm, id int) {
	if err := closeBounty(cur.Previous().Address(), id); err != nil {
		panic(err)
	}
}

// SubmitContribution records a developer's work with an evidence reference
// or content hash.
func SubmitContribution(cur realm, bountyID int, evidenceHash, evidenceRef string) int {
	id, err := submitContribution(cur.Previous().Address(), bountyID, evidenceHash, evidenceRef)
	if err != nil {
		panic(err)
	}
	return id
}

// ApproveContribution lets the authorized reviewer approve a pending
// submission. Approval alone does not pay; settlement is a separate step.
func ApproveContribution(cur realm, submissionID int) {
	if err := approveContribution(cur.Previous().Address(), submissionID); err != nil {
		panic(err)
	}
}

// RejectContribution lets the authorized reviewer reject with a reason.
func RejectContribution(cur realm, submissionID int, reason string) {
	if err := rejectContribution(cur.Previous().Address(), submissionID, reason); err != nil {
		panic(err)
	}
}

// ---------------------------------------------------------------------------
// Read-only queries
// ---------------------------------------------------------------------------

// GetBounty returns a copy of the bounty with the given ID.
func GetBounty(id int) Bounty {
	b, err := findBounty(id)
	if err != nil {
		panic(err)
	}
	return *b
}

// GetBountyCount returns the number of bounties created so far.
func GetBountyCount() int {
	return len(bounties)
}

// GetSubmission returns a copy of the submission with the given ID.
func GetSubmission(id int) Submission {
	s, err := findSubmission(id)
	if err != nil {
		panic(err)
	}
	return *s
}

// GetSubmissionCount returns the number of submissions recorded so far.
func GetSubmissionCount() int {
	return len(submissions)
}

// GetDeveloperProfile returns the Contribution Passport record for an
// address. A zero record is returned for developers with no history yet.
func GetDeveloperProfile(addr address) DeveloperProfile {
	if p := findProfile(addr); p != nil {
		return *p
	}
	return DeveloperProfile{Address: addr}
}

// ---------------------------------------------------------------------------
// Rendering
// ---------------------------------------------------------------------------

// Render returns a Markdown summary for gnoweb. It prints counts only:
// user-supplied strings (titles, descriptions) are never written into
// rendered output (see the Gno security guide: Render input is
// attacker-controlled).
func Render(path string) string {
	var sb strings.Builder
	sb.WriteString("# BountyRail\n\n")
	sb.WriteString("Proof of Work. Proof of Contribution. Fair Rewards.\n\n")
	sb.WriteString("Bounties: " + strconv.Itoa(len(bounties)) + " · Submissions: " + strconv.Itoa(len(submissions)) + "\n")
	return sb.String()
}

// now returns the current block height (Gno v1.8.1 exposes no wall-clock API).
func now() int64 {
	return runtime.ChainHeight()
}
