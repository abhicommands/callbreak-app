# Playing against the Callbreak bots

**Count what each player still needs.** If you bid three, taking your third trick moves your score from −3 to +3. The fourth trick adds just 0.1. Once you're safe, keeping a close rival on two tricks when they bid three can be worth a six-point swing. If the trick has to go somewhere, try to give it to someone who has already made their call and is well away from you in the standings.

## How to read a hand

1. **Count spades first.** There are 13. If seven have appeared and you hold three, opponents have three left between them. Track the highest missing spade and who can still have it. Repeat for the suit you plan to lead.
2. **Remember who ran out of each suit.** If a player discards on a heart lead, they have no hearts. If they discarded a club while a heart was winning, they also had no spades. A legal winning cut was compulsory.
3. **Use failures to overtake.** If a player follows with 7♥ under a winning J♥, they can't have Q♥, K♥ or A♥. If a spade was already winning, following with 7♥ tells you nothing about their higher hearts. Following suit takes priority.
4. **Distinguish missing trumps from low trumps.** A player void in hearts who can't beat a 10♠ cut has no higher spade. They can still hold 9♠ or lower. Don't assume your next ace is safe.
5. **Plan for the next lead.** Cash a vulnerable ace before opponents run out of its suit. With several high spades, consider drawing trumps first. With only a few low spades, making yourself void in a short suit may create your best chance to cut.

## When to lead low from A♥ and 2♥

You have the lead with two tricks left. All spades are gone. You have made your call of one. The next player has made five and holds K♥ and a diamond. Your closest rival needs one more for four and holds J♥ and 6♥. The last player has two diamonds. You can deduce these suits and the location of K♥ from earlier cuts and failures to overtake.

**Lead 2♥.** The player who has made five must take the trick with K♥ and lead a diamond. Your rival cannot win either trick. Leading A♥ would take the king and leave you on lead with 2♥. That earns you an extra 0.1 but lets your rival score +4 instead of −4.

Change your call to two and **lead A♥**. Now the same trick turns your −2 into +2. The [decision tests](test/tableBots.test.js) also show how the lead changes when both opponents need one more trick and their standings switch.

Before the final round the bot checks the score gap both now and if both calls succeed. Someone four points behind who bids five against your one can draw level. Blocking their fifth trick can matter just as much as stopping someone who is already level with you.

## Choosing a bid

Count solid tricks separately from chances. A lone king can fall under the ace. A king with a small card beside it has a better chance of surviving. A long spade suit gives you control later, especially after higher trumps have gone.

Suppose three tricks are certain and a fourth is possible. Calling four earns **0.9 more** than calling three if you succeed, but **7 less** if you take exactly three. For points alone, the fourth trick needs to be better than a 7 ÷ 7.9 chance, about **89%**. You might still take that risk if three can't win the final game. That calculation assumes the same tricks either way and an ordinary played deal.

- In online rounds 1–4, the last bidder must bring the table to at least nine on new tables. Exactly nine awards everyone their bid plus 0.1 immediately. With calls of 2, 2 and 2, you can lock in 3.1 by calling three. Calling four puts the hand into play.
- In round 5, everyone can call 1–13. A total of nine plays normally.
- A call of 8 or more creates a separate game. Highest call leads, with the earlier bidder winning ties. At 10 or higher the pool doubles. Defenders need six tricks between them to break an eight, or four to break a ten. The interrupted regular deal restarts with fresh cards and the same bidding order.
- For final settlement, exact scores of 1, 2, 3, 4 and 5 in any order rank first, followed by five identical scores, then ordinary totals. A winner above 20 doubles all payments. A loser below zero doubles their own payment. Both can apply. An extra tenth can matter a lot at these boundaries.

## A game you can win while missing your call

You start round 5 ahead 12 to 11. The other two players have 2 points each. Everyone calls three. With two tricks left, you have one trick and your closest rival has two. All spades and the ace of diamonds are gone. The lead is 2♦, the next player discards Q♣, and you hold **J♦ and K♦**. Your closest rival plays last.

**Play K♦.** If the rival has Q♦ they must play it now, and you can win the last trick with J♦. If the leader holds Q♦ instead, you may miss your bid and finish on 9. Your rival still misses theirs and finishes on 8. Playing J♦ first lets a rival holding Q♦ reach three and beat you. This position is in [the decision tests](test/tableBots.test.js), which check every legal reply in all three possible layouts.

## How much the bot thinks

The Worker gives each bot only its hand, the public plays, bids and scores. The bot uses the same follow, cut and overtake rules as the table. It tracks which cards remain possible for each seat and gives more weight to hands consistent with the bids. Earlier played deals in this game give it a small clue about overbidding and underbidding. It has no persistent player profiles and calls no external AI service.

At the start there are **84,478,098,072,866,400** possible ways to divide the unseen 39 cards among three players. The bot compares bids on 36 possible layouts. It projects cautious, balanced, aggressive and unpredictable players, including occasional surprising legal bids and plays. It compares its options on the same layouts and styles. It updates its predictions after each real play.

For most card decisions it samples 18–44 layouts, or checks them all if fewer remain. It tries each legal card and simulates the rest of the deal. The score considers making its own bid, denying nearby rivals, first place and expected payments. When comparing regular-game standings, it gives outgoing payments 20% more weight than receipts. For example, a small chance of first may be worth passing up if chasing it often means paying for fourth. It assumes a split for tied winners and skips final payment estimates if the roster changes.

In the last two tricks, and sometimes the last three, the bot can search every feasible layout and every legal continuation. In regular rounds 1–4 it protects its own call if a move guarantees it across all those possibilities. In a fixed-roster final round it gives priority to guaranteed outright first place. Otherwise it estimates what each player would choose. A prediction of 100% in a sample can still be wrong.

The pauses of about 1.6 seconds for bids, 1.35 seconds for most plays and 1.1 seconds late in the hand set the pace. A longer timer doesn't expand the search. Open **Game Log → Bot decisions** after a deal to see the chosen action, alternatives and scenario counts. The JSON export carries the same notes.

## Local comparison before the call and payment changes

In 1,160 simulated five-round games, one updated bot and one bot from commit `d14fb3a` faced two scripted opponents. Each pair of games swapped the bots' seats on the same deals. The opponents rotated between cautious play, aggressive play and a style that picked a random legal card one turn in four. Ties split first-place credit. Payouts used 5, 10 and 15, including high-call replays.

The updated bot earned 445 first-place shares (38.4%) and +9,970 simulated ledger units. The previous bot earned 450 (38.8%) and +9,695 units. In a separate 200 games with two seats per version, the updated pair earned 102.5 first-place shares and the previous pair 97.5. These differences are small. The simulations show specific tactical gains and no clear overall winner. They can't establish a win rate against real people.
