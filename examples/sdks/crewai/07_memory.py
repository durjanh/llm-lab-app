"""Task 7, CrewAI: memory across turns is Flow state, saved by @persist and found again by its id.

CrewAI's own `memory=True` is long-term recall: it embeds what was said and searches it by similarity, so it needs an
embedder, and its providers take an API key, not the Entra sign-in this lab uses. A conversation needs the exact
earlier messages, which is what a Flow's state (ChatState.messages) holds. Kicking off with the same id restores the
state; a new id starts empty. The store here is a temporary SQLite file; the same code keeps it across restarts.
"""
import tempfile

from crew_common import make_analyst
from crewai.flow.conversation import ChatState
from crewai.flow.flow import Flow, start
from crewai.flow.persistence import SQLiteFlowPersistence, persist

from shared import checks, tasks

analyst = make_analyst(goal="Answer questions about engagements, remembering the conversation")
store = SQLiteFlowPersistence(tempfile.mkdtemp() + "/flows.db")


class Chat(Flow[ChatState]):
    @start()
    @persist(store)
    def turn(self) -> str:
        self.state.messages.append({"role": "user", "content": self.state.last_user_message})
        answer = analyst.kickoff(self.state.messages).raw  # the whole conversation so far goes to the model
        self.state.messages.append({"role": "assistant", "content": answer})
        return answer


def ask(thread: str, text: str) -> str:
    answer = Chat(persistence=store, suppress_flow_events=True).kickoff(inputs={"id": thread, "last_user_message": text})
    print(f"\n[{thread}] {text}\n{answer}")
    return answer


ask("alex", tasks.MEMORY_TURNS[0])
second = ask("alex", tasks.MEMORY_TURNS[1])
fresh = ask("someone-else", tasks.MEMORY_FRESH)
print(f"\nmessages saved on thread alex: {len(store.load_state('alex')['messages'])}")
checks.memory_ok(second, fresh)
