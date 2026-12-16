#!/usr/bin/python3
"""Print the rule IDs (short, without xccdf_org.ssgproject.content_rule_) that an XCCDF profile of a SCAP source data
stream selects, as a JSON list. Read-only. Usage: profile_rules.py <data stream file> <full profile ID>"""
import json
import sys
import xml.etree.ElementTree as ElementTree

XCCDF = "{http://checklists.nist.gov/xccdf/1.2}"
PREFIX = "xccdf_org.ssgproject.content_rule_"
data_stream, profile_id = sys.argv[1], sys.argv[2]
rules = set()
found = False
for _event, element in ElementTree.iterparse(data_stream, events=("end",)):
    if element.tag == XCCDF + "Profile":
        if element.get("id") == profile_id:
            found = True
            for select in element.findall(XCCDF + "select"):
                idref = select.get("idref", "")
                if idref.startswith(PREFIX):
                    if select.get("selected") == "true":
                        rules.add(idref[len(PREFIX):])
                    else:
                        rules.discard(idref[len(PREFIX):])
        element.clear()
    elif element.tag in (XCCDF + "Rule", XCCDF + "Group", XCCDF + "Value"):
        element.clear()
if not found:
    sys.exit("profile " + profile_id + " not found in " + data_stream)
print(json.dumps(sorted(rules)))
