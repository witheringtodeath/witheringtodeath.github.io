;; ==================================================================
;;  MAKING UTM'S BUILDING UPGRADES LAST
;;  Savings Tracker: do the savings from re-tuning hold over time?
;;
;;  Model by Nicolas Vargas Gonzalez
;;  MScSM, University of Toronto Mississauga
;; ==================================================================
;;
;;  One tick = one month, from January 2024 to December 2030.
;;  Each building is re-tuned in a given month. After that, its
;;  savings can slowly drift and can drop when occupants override
;;  settings. Savings are measured the IPMVP Option C way: a
;;  weather-adjusted baseline is fitted on the months before the
;;  work, and compared with actual use after it.

breed [ bldgs bldg ]
breed [ people person ]
breed [ trucks truck ]
breed [ tags tag ]

globals [
  hdd cdd dd               ; this month's heating / cooling degree-days, and their sum
  year-swing               ; some years are colder or milder than others
  total-overrides
  total-fixes
  kept-pct                 ; % of expected savings still delivered (last 12 months)
  t-kept                   ; t CO2e per year kept, scaled to UTM's 250 t estimate
  date-tag
  initialized?
]

bldgs-own [
  idx bname area efactor
  retune-tick retuned? target saving
  dd-hist use-hist         ; months before re-tuning (to build the baseline)
  base-a base-b            ; baseline: energy = base-a + base-b * degree-days
  pred-hist act-hist       ; months after re-tuning: baseline vs actual
  recent                   ; last 3 measured savings (for the alert)
  last-use last-pred
  fixing? fix-timer
  overrides-here
  cx cy hw hh
  foot edge                ; footprint patches and their outline
  name-tag
]

people-own [ home-b mood-timer ]
trucks-own [ job ]
tags-own [ ]
patches-own [ road? ]

;; ------------------------------------------------------------------
;;  SETUP
;; ------------------------------------------------------------------

to startup
  setup
end

to setup
  clear-all
  set initialized? true
  draw-campus
  load-buildings
  place-buildings
  create-tags 1 [
    set shape "blank" set size 0.1 setxy -18 22.5
    set label "UTM  |  BUILDING SAVINGS TRACKER" set label-color [200 210 225]
  ]
  create-tags 1 [
    set shape "blank" set size 0.1 setxy 36 22.5
    set label-color white
    set date-tag self
  ]
  plant-trees
  reset-ticks
  set year-swing 1
  set-weather
  update-campus-numbers
  update-visuals
end

to draw-campus
  ask patches [
    let g random 7
    set road? false
    set pcolor (list (48 + g) (94 + g) (60 + g))             ; lawn
    if pycor >= 21 [ set pcolor [30 40 58] ]                 ; banner
    if pycor < 21 and (abs pxcor = 20 or pxcor = 0 or pycor = 6 or pycor = -8) [
      set road? true
      set pcolor [88 92 98]                                  ; campus roads
    ]
    if pycor < 21 and (pxcor = 0 or pycor = -8) [ set pcolor [98 102 108] ]
  ]
end

to load-buildings
  let rows []
  ifelse file-exists? "buildings.csv" [
    file-open "buildings.csv"
    while [ not file-at-end? ] [
      let row-text trim file-read-line
      if length row-text > 0 [
        if first row-text != "#" and not (length row-text >= 4 and substring row-text 0 4 = "name") [
          let f split-csv row-text
          if length f >= 4 [
            set rows lput (list trim item 0 f
                                read-from-string trim item 1 f
                                trim item 2 f
                                read-from-string trim item 3 f) rows
          ]
        ]
      ]
    ]
    file-close
  ] [
    set rows default-buildings
  ]
  if length rows > 12 [ set rows sublist rows 0 12 ]
  let i 0
  foreach rows [ r ->
    create-bldgs 1 [
      set idx i + 1
      set bname item 0 r
      set area item 1 r
      set retune-tick month-index item 2 r
      set efactor item 3 r
      set hidden? true
    ]
    set i i + 1
  ]
end

to plant-trees
  let spots patches with [ pycor < 20 and pycor > -24 and abs pxcor < 40 and
                           not any? (patch-set self neighbors) with [ road? ] and
                           not any? bldgs with [ abs (xcor - [pxcor] of myself) <= hw + 3 and
                                                 abs (ycor - [pycor] of myself) <= hh + 4 ] ]
  ask n-of min list 40 count spots spots [
    sprout 1 [
      set breed tags
      set shape "tree" set size 2 + random-float 1
      set color one-of [ [34 110 60] [44 124 66] [30 96 54] ]
    ]
  ]
end

;; Example list, used only if buildings.csv is missing
to-report default-buildings
  report [
    [ "Maanjiwe"     20500 "2026-03" 1.00 ]
    [ "IB"           13000 "2026-06" 0.90 ]
    [ "Deerfield"    10440 "2026-09" 1.00 ]
    [ "Library"      10080 "2027-01" 0.85 ]
    [ "Innovation"    6300 "2027-04" 0.95 ]
    [ "Kaneff"        3000 "2027-07" 1.10 ]
    [ "RAWC"          6780 "2027-10" 1.30 ]
    [ "Health Sci"    5960 "2028-01" 1.20 ]
    [ "Davis"        20000 "2028-04" 1.15 ]
    [ "CCT"           9000 "2028-08" 1.00 ]
    [ "HMALC"        10000 "2029-01" 0.90 ]
    [ "Oscar Peterson" 8000 "2029-06" 0.80 ]
  ]
end

to place-buildings
  let xs [ -30 -10 10 30 ]
  let ys [ 14 -1 -16 ]
  ask bldgs [
    set cx item ((idx - 1) mod 4) xs
    set cy item floor ((idx - 1) / 4) ys
    set hw max list 3 min list 7 round (sqrt area / 20)
    set hh max list 2 round (hw * 0.6)
    setxy cx cy
    set foot patches with [ abs (pxcor - [cx] of myself) <= [hw] of myself and
                            abs (pycor - [cy] of myself) <= [hh] of myself ]
    set edge foot with [ abs (pxcor - [cx] of myself) = [hw] of myself or
                         abs (pycor - [cy] of myself) = [hh] of myself ]
    set retuned? false
    set target 0 set saving 0
    set dd-hist [] set use-hist [] set pred-hist [] set act-hist [] set recent []
    set fixing? false set fix-timer 0 set overrides-here 0
    let me-b self
    hatch-tags 1 [
      set shape "blank" set size 0.1
      setxy ([cx] of me-b + 0.5 + length [bname] of me-b / 3) ([cy] of me-b - [hh] of me-b - 2)
      set hidden? false
      set label [bname] of me-b set label-color [230 235 240]
      ask me-b [ set name-tag myself ]
    ]
    hatch-people max list 2 min list 7 round (area / 3000) [
      set home-b me-b
      set hidden? false
      set shape "person" set size 1.4 set color [235 238 242]
      set mood-timer 0
      setxy ([cx] of me-b + (random-float 2 - 1) * ([hw] of me-b - 1))
            ([cy] of me-b + (random-float 2 - 1) * ([hh] of me-b - 1))
    ]
  ]
end

;; ------------------------------------------------------------------
;;  GO
;; ------------------------------------------------------------------

to go
  if initialized? != true [ setup ]
  if ticks >= 84 [ stop ]
  if ticks mod 12 = 0 [ set year-swing 1 + random-normal 0 0.08 ]
  set-weather
  ask bldgs [ run-month ]
  update-campus-numbers
  update-people
  update-visuals
  do-plots
  tick
end

to go-one-year
  repeat 12 [ if ticks < 84 [ go ] ]
end

;; Approximate monthly degree-day normals for the Toronto area
to set-weather
  let m ticks mod 12
  let hdd-normal item m [ 680 600 520 330 160 40 5 10 80 260 410 590 ]
  let cdd-normal item m [ 0 0 0 0 10 60 130 110 30 0 0 0 ]
  set hdd max list 0 (hdd-normal * year-swing * (1 + random-normal 0 0.06))
  set cdd max list 0 (cdd-normal * (2 - year-swing) * (1 + random-normal 0 0.10))
  set dd hdd + cdd
end

to run-month
  if not retuned? and ticks >= retune-tick [ start-retune ]
  if retuned? [
    set saving saving * (1 - drift-rate / 100)
    occupant-pressure
  ]
  ;; monthly energy use (kWh-equivalent): base load + weather-driven part
  let true-use area * efactor * (10 + 0.032 * dd)
  let actual true-use * (1 - saving) * (1 + random-normal 0 0.03)
  set last-use actual
  ifelse retuned? [
    let pred base-a + base-b * dd
    set last-pred pred
    set pred-hist lput pred pred-hist
    set act-hist lput actual act-hist
    set recent lput ((pred - actual) / pred) recent
    if length recent > 3 [ set recent but-first recent ]
    facilities-check
  ] [
    set last-pred 0
    set dd-hist lput dd dd-hist
    set use-hist lput actual use-hist
  ]
end

to start-retune
  set retuned? true
  set target expected-saving / 100 * (0.7 + random-float 0.6)
  set saving target
  fit-baseline
end

;; IPMVP Option C baseline: straight line of energy use against degree-days,
;; fitted on every month before the re-tuning
to fit-baseline
  ifelse length dd-hist >= 6 [
    let mx mean dd-hist
    let my mean use-hist
    let sxy sum (map [ [x y] -> (x - mx) * (y - my) ] dd-hist use-hist)
    let sxx sum (map [ x -> (x - mx) ^ 2 ] dd-hist)
    set base-b ifelse-value (sxx > 0) [ sxy / sxx ] [ 0 ]
    set base-a my - base-b * mx
  ] [
    set base-a area * efactor * 10
    set base-b area * efactor * 0.032
  ]
end

to occupant-pressure
  let weather-load (hdd / 600) + (cdd / 100)     ; about 1 in a cold or hot month
  let depth saving / 0.16                        ; deeper savings, tighter settings
  let p (override-rate / 100) * weather-load * depth
  if consult-occupants? [ set p p * 0.4 ]
  if random-float 1 < p [
    set saving saving * 0.8
    set overrides-here overrides-here + 1
    set total-overrides total-overrides + 1
    ask n-of 1 people with [ home-b = myself ] [ set mood-timer 3 ]
  ]
end

to facilities-check
  if fixing? [
    set fix-timer fix-timer - 1
    if fix-timer <= 0 [
      set saving target
      set fixing? false
      set recent []
      set total-fixes total-fixes + 1
      ask trucks with [ job = myself ] [ die ]
    ]
    stop
  ]
  if monitoring? and length recent = 3 and mean recent < target * alert-level / 100 [
    set fixing? true
    set fix-timer response-time
    let me-b self
    hatch-trucks 1 [
      set job me-b
      set hidden? false
      set shape "truck" set size 3.2
      set color [3 70 148]                       ; Chelsea FC blue
      setxy ([cx] of me-b + [hw] of me-b + 2.5) ([cy] of me-b + [hh] of me-b)
      set heading 90
    ]
  ]
end

;; ------------------------------------------------------------------
;;  RESULTS
;; ------------------------------------------------------------------

to update-campus-numbers
  let done bldgs with [ retuned? and not empty? pred-hist ]
  ifelse any? done [
    let expected 0
    let delivered 0
    ask done [
      let n min list 12 length pred-hist
      let p sublist pred-hist (length pred-hist - n) (length pred-hist)
      let a sublist act-hist (length act-hist - n) (length act-hist)
      set expected expected + target * sum p
      set delivered delivered + (sum p - sum a)
    ]
    set kept-pct 100 * delivered / expected
    set t-kept 250 * (count done / count bldgs) * kept-pct / 100
  ] [
    set kept-pct 0
    set t-kept 0
  ]
end

to-report focus-bldg
  report one-of bldgs with [ idx = focus ]
end

to-report focus-name
  let b focus-bldg
  report ifelse-value (b = nobody) [ "-" ] [ [bname] of b ]
end

to-report focus-status
  let b focus-bldg
  if b = nobody [ report "-" ]
  if not [retuned?] of b [ report (word "re-tuning in " month-label [retune-tick] of b) ]
  if [fixing?] of b [ report "being fixed" ]
  if empty? [recent] of b [ report "just re-tuned" ]
  report (word precision (100 * mean [recent] of b) 1 "% saved (target "
               precision (100 * [target] of b) 1 "%)")
end

to-report retuned-count
  report count bldgs with [ retuned? ]
end

to-report date-label                  ; the month just simulated
  report ifelse-value (ticks = 0) [ month-label 0 ] [ month-label (ticks - 1) ]
end

;; ------------------------------------------------------------------
;;  LOOK
;; ------------------------------------------------------------------

to update-visuals
  ask bldgs [
    let c status-color
    let rim ifelse-value (idx = focus) [ [255 214 64] ] [ map [ v -> v * 0.6 ] c ]
    ask foot [ set pcolor c ]
    ask edge [ set pcolor rim ]
    let txt ifelse-value (retuned? and not empty? recent)
      [ (word bname "  " round (100 * mean recent) "%") ] [ bname ]
    let x0 cx
    ask name-tag [ set label txt  set xcor x0 + 0.5 + length txt / 3 ]
  ]
  let m ticks mod 12
  let band ifelse-value (member? m [ 11 0 1 2 ]) [ [34 58 98] ]
           [ ifelse-value (member? m [ 5 6 7 ]) [ [112 66 40] ] [ [30 40 58] ] ]
  ask patches with [ pycor >= 21 ] [ set pcolor band ]
  ask date-tag [ set label month-label ticks ]
end

to-report status-color
  if not retuned? [ report [150 155 160] ]
  let r saving / target
  if r >= 0.8 [ report [64 168 104] ]
  if r >= 0.5 [ report [232 172 58] ]
  report [208 78 68]
end

to update-people
  ask people [
    if mood-timer > 0 [ set mood-timer mood-timer - 1 ]
    set color ifelse-value (mood-timer > 0) [ [235 70 60] ] [ [235 238 242] ]
    let b home-b
    rt random 360
    fd 0.7
    if abs (xcor - [cx] of b) > [hw] of b - 1 or abs (ycor - [cy] of b) > [hh] of b - 1 [
      facexy [cx] of b [cy] of b
      fd 1
    ]
  ]
end

to do-plots
  let yr 2024 + ticks / 12
  set-current-plot "Savings kept (% of expected)"
  if any? bldgs with [ retuned? and not empty? pred-hist ] [
    set-current-plot-pen "measured" plotxy yr kept-pct
    set-current-plot-pen "target" plotxy yr 100
  ]
  set-current-plot "Focus building: energy use (MWh/month)"
  let b focus-bldg
  if b != nobody [
    set-current-plot-pen "actual" plotxy yr [last-use] of b / 1000
    if [last-pred] of b > 0 [
      set-current-plot-pen "baseline" plotxy yr [last-pred] of b / 1000
    ]
  ]
  set-current-plot "Overrides and fixes (total)"
  set-current-plot-pen "overrides" plotxy yr total-overrides
  set-current-plot-pen "fixes" plotxy yr total-fixes
end

;; ------------------------------------------------------------------
;;  HELPERS
;; ------------------------------------------------------------------

to-report month-index [ s ]          ; "2026-03" -> months since Jan 2024
  let y read-from-string substring s 0 4
  let m read-from-string substring s 5 7
  report max list 12 ((y - 2024) * 12 + (m - 1))
end

to-report month-label [ t ]
  report (word item (t mod 12) [ "Jan" "Feb" "Mar" "Apr" "May" "Jun" "Jul" "Aug" "Sep" "Oct" "Nov" "Dec" ]
               " " (2024 + floor (t / 12)))
end

to-report split-csv [ s ]
  let out []
  let cur ""
  foreach (range length s) [ i ->
    let c item i s
    ifelse c = "," [ set out lput cur out set cur "" ] [ set cur word cur c ]
  ]
  report lput cur out
end

to-report trim [ s ]
  while [ length s > 0 and (first s = " " or first s = "\t") ] [ set s but-first s ]
  while [ length s > 0 and (last s = " " or last s = "\t" or last s = "\r") ] [ set s but-last s ]
  report s
end
@#$#@#$#@
GRAPHICS-WINDOW
215
10
954
461
-1
-1
9.0
1
10
1
1
1
0
0
0
1
-40
40
-24
24
1
1
1
ticks
15.0

TEXTBOX
8
6
210
44
BUILDING SAVINGS TRACKER\nUTM re-tuning, 2024-2030
12
0.0
1

BUTTON
5
46
105
80
setup
setup
NIL
1
T
OBSERVER
NIL
NIL
NIL
NIL
0

BUTTON
110
46
210
80
go
go
T
1
T
OBSERVER
NIL
NIL
NIL
NIL
0

BUTTON
5
84
105
117
1 month
go
NIL
1
T
OBSERVER
NIL
NIL
NIL
NIL
0

BUTTON
110
84
210
117
1 year
go-one-year
NIL
1
T
OBSERVER
NIL
NIL
NIL
NIL
0

TEXTBOX
8
126
210
144
FACILITIES
10
0.0
1

SWITCH
5
142
210
175
monitoring?
monitoring?
1
1
-1000

SLIDER
5
178
210
211
alert-level
alert-level
30
90
60
5
1
%
HORIZONTAL

SLIDER
5
214
210
247
response-time
response-time
1
12
3
1
1
months
HORIZONTAL

TEXTBOX
8
256
210
274
RE-TUNING
10
0.0
1

SLIDER
5
272
210
305
expected-saving
expected-saving
5
30
16
1
1
%
HORIZONTAL

SLIDER
5
308
210
341
drift-rate
drift-rate
0
2
0.3
0.1
1
%/month
HORIZONTAL

TEXTBOX
8
350
210
368
OCCUPANTS
10
0.0
1

SWITCH
5
366
210
399
consult-occupants?
consult-occupants?
1
1
-1000

SLIDER
5
402
210
435
override-rate
override-rate
0
15
4
0.5
1
%
HORIZONTAL

TEXTBOX
8
444
210
462
FOCUS BUILDING
10
0.0
1

SLIDER
5
460
210
493
focus
focus
1
12
1
1
1
NIL
HORIZONTAL

TEXTBOX
8
500
210
640
Grey = not re-tuned yet\nGreen = savings holding\nAmber = slipping\nRed = mostly lost\nYellow outline = focus building\n% on a building = measured saving\nRed person = setting overridden\nTruck = Facilities fixing it
10
0.0
1

MONITOR
215
466
330
514
Month
date-label
0
1
11

MONITOR
333
466
448
514
Re-tuned
(word retuned-count " of " count bldgs)
0
1
11

MONITOR
451
466
566
514
Savings kept %
ifelse-value (retuned-count = 0) [ "-" ] [ precision kept-pct 1 ]
0
1
11

MONITOR
569
466
684
514
t CO2e/yr kept
ifelse-value (retuned-count = 0) [ "-" ] [ round t-kept ]
0
1
11

MONITOR
687
466
802
514
Overrides
total-overrides
0
1
11

MONITOR
805
466
954
514
Fixes
total-fixes
0
1
11

MONITOR
215
518
448
566
Focus building
focus-name
0
1
11

MONITOR
451
518
954
566
Focus status
focus-status
0
1
11

PLOT
964
10
1414
200
Savings kept (% of expected)
year
%
2024.0
2031.0
0.0
120.0
true
true
"" ""
PENS
"measured" 1.0 0 -13345367 true "" ""
"target" 1.0 0 -7500403 true "" ""

PLOT
964
205
1414
395
Focus building: energy use (MWh/month)
year
MWh
2024.0
2031.0
0.0
10.0
true
true
"" ""
PENS
"actual" 1.0 0 -14737633 true "" ""
"baseline" 1.0 0 -955883 true "" ""

PLOT
964
400
1414
566
Overrides and fixes (total)
year
count
2024.0
2031.0
0.0
10.0
true
true
"" ""
PENS
"overrides" 1.0 0 -2674135 true "" ""
"fixes" 1.0 0 -13345367 true "" ""
@#$#@#$#@
## WHAT IS IT?

UTM is re-tuning the heating, cooling and ventilation controls in 12 buildings between 2026 and 2029, and expects to save about 250 t CO2e a year from this work. This model asks a simple question: **do those savings hold over time, and what keeps them from fading?**

Each building is re-tuned in a given month. After that, its savings can fade in two ways: slow drift (equipment and settings wearing out of tune) and overrides (occupants who are too warm or too cold get settings changed). Facilities can monitor the data and fix buildings whose savings drop.

## HOW IT WORKS

* **Time.** One tick is one month, from January 2024 to December 2030.
* **Weather.** Each month has heating and cooling degree-days based on approximate Toronto-area normals, with some years colder or milder than others.
* **Energy use.** Each building uses a base amount of energy plus a part that rises with the weather. After re-tuning, its use drops by its saving.
* **Measuring the savings (IPMVP Option C).** When a building is re-tuned, the model fits a straight line of its monthly energy use against degree-days, using the months before the work (the baseline). Each month after, the baseline estimates what the building would have used in that weather. The difference with actual use is the measured saving. This is how savings are checked at the whole-building level under the International Performance Measurement and Verification Protocol.
* **Drift.** Savings shrink a little every month (drift-rate).
* **Overrides.** In cold or hot months, and when savings are deep, there is a chance that occupants get a setting changed. Each override removes 20% of the building's remaining saving. Informing and consulting occupants lowers that chance.
* **Facilities.** With monitoring on, Facilities looks at the last three months of measured savings. If they fall below the alert level, a truck is sent, and after the response time the building's savings are restored.

## HOW TO USE IT

1. Press **setup**, then **go** (or **1 month** / **1 year** to step through).
2. Watch the buildings change colour as they are re-tuned and as their savings hold or fade.
3. Use **focus** to pick a building. Its energy use and IPMVP baseline appear in the middle plot.
4. Turn on **monitoring?** and **consult-occupants?** and run it again to compare.

**Colours.** Grey = not re-tuned yet. Green = at least 80% of its savings left. Amber = 50 to 80%. Red = less than 50%. Yellow outline = focus building. The % on a building is its measured saving over the last three months.

**Results.** *Savings kept %* compares the savings actually measured over the last 12 months with what the re-tuned buildings were expected to save. *t CO2e/yr kept* scales that to UTM's estimate of 250 t a year for all 12 buildings.

## THE BUILDING LIST

The model reads **buildings.csv** from the same folder. Each line has a name, floor area (m2), re-tuning month (YYYY-MM) and an energy factor (1.0 = average energy use per m2). The list included is an example only: the actual 12 buildings and their dates still need to be confirmed with Facilities. If the file is missing, the model uses the same example list. Up to 12 buildings are shown.

## THINGS TO TRY

* Run with both switches off, then with only monitoring on, then with only consult-occupants on, then both. Compare *Savings kept %* at the end of 2030.
* Raise **response-time**. How much does a slow fix cost?
* Raise **expected-saving**. Deeper savings mean tighter settings and more overrides.
* Set **drift-rate** to 0 to see the effect of overrides alone.

## LIMITATIONS

* Building data, energy factors and occupant behaviour are placeholders until real data is available. The model is a proof of concept.
* Energy use is one combined number per building (electricity and gas together).
* The baseline uses one weather variable (total degree-days). A real analysis would check the baseline's fit using ASHRAE Guideline 14.
* Results change from run to run because of weather and chance. Compare several runs before drawing conclusions.

## REFERENCES

* Efficiency Valuation Organization. (2022). *International Performance Measurement and Verification Protocol (IPMVP)*.
* Mills, E. (2011). Building commissioning: A golden opportunity for reducing energy costs and greenhouse gas emissions in the United States. *Energy Efficiency, 4*, 145-173.
* Stroh, D. P. (2015). *Systems thinking for social change*. Chelsea Green Publishing.
* University of Toronto Mississauga. (2024). *Broader public sector energy conservation and demand management plan (updated)*.
* University of Toronto Mississauga. (2025). *Sustainability Strategic Plan progress report, May 2024-2025*.
@#$#@#$#@
default
true
0
Polygon -7500403 true true 150 5 40 250 150 205 260 250

blank
false
0
Circle -16777216 true false 148 148 4

person
false
0
Circle -7500403 true true 110 5 80
Polygon -7500403 true true 105 90 120 195 90 285 105 300 135 300 150 225 165 300 195 300 210 285 180 195 195 90
Rectangle -7500403 true true 127 79 172 94
Polygon -7500403 true true 195 90 240 150 225 180 165 105
Polygon -7500403 true true 105 90 60 150 75 180 135 105

tree
false
0
Circle -7500403 true true 118 3 94
Rectangle -6459832 true false 120 195 180 300
Circle -7500403 true true 65 21 108
Circle -7500403 true true 116 41 127
Circle -7500403 true true 45 90 120
Circle -7500403 true true 104 74 152

truck
false
0
Rectangle -7500403 true true 4 45 195 187
Polygon -7500403 true true 296 193 296 150 259 134 244 104 208 104 207 194
Rectangle -1 true false 195 60 195 105
Polygon -16777216 true false 238 112 252 141 219 141 218 112
Circle -16777216 true false 234 174 42
Rectangle -7500403 true true 181 185 214 194
Circle -16777216 true false 144 174 42
Circle -16777216 true false 24 174 42
Circle -7500403 false true 24 174 42
Circle -7500403 false true 144 174 42
Circle -7500403 false true 234 174 42
@#$#@#$#@
NetLogo 6.4.0
@#$#@#$#@

@#$#@#$#@

@#$#@#$#@

@#$#@#$#@

@#$#@#$#@
default
0.0
-0.2 0 0.0 1.0
0.0 1 1.0 0.0
0.2 0 0.0 1.0
link direction
true
0
Line -7500403 true 150 150 90 180
Line -7500403 true 150 150 210 180
@#$#@#$#@
0
@#$#@#$#@
